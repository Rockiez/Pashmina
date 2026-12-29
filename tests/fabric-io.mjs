import assert from 'node:assert/strict'
import { loadFabricModel, parseOBJ, parseGLB } from '../engine/io.js'
import { fabricGLB } from './fabric-glb.mjs'

const square = [
  'mtllib missing.mtl', '# millimetres', 'v 0 0 0', 'v 1000 0 0', 'v 1000 1000 0', 'v 0 1000 0',
  'vt 0 0', 'vt 1 0', 'vt 1 1', 'vt 0 1', 'vt .25 0', 'vn 0 0 1', 'vn 0 0 -1'
].join('\r\n') + '\r\n'
const obj = square + 'usemtl A\nf 1/1/1 2/2/1 3/3/1\nusemtl B\nf -4/1/2 -2/3/2 -1/4/2 # shared'
const local = await loadFabricModel(new File([obj], 'square.OBJ'), {unitScale:.001})
assert.equal(local.name,'square.OBJ')
assert.deepEqual(local.clips,[])
assert.deepEqual(local.mesh, {
  positions:new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0]),
  indices:new Uint32Array([0,1,2, 0,2,3]),
  uv:new Float32Array([0,0, 1,0, 1,1, 0,1])
})
assert.deepEqual((await loadFabricModel(new Blob([obj]), {unitScale:.001})).mesh,local.mesh)
const seam = parseOBJ(obj.replace('-4/1/2','-4/5/2')).mesh
assert.deepEqual([...seam.indices],[0,1,2, 3,2,4])
assert.deepEqual([...seam.uv],[0,0, 1,0, 1,1, .25,0, 0,1])
const duplicate = parseOBJ(square + 'v 0 0 0\nf 1 2 3\nf 5 3 4').mesh
assert.equal(duplicate.positions.length, 15)
assert.equal(duplicate.uv,undefined)
const quad = parseOBJ(square + 'f 1//1 2//1 \\\r\n3//1 4//1').mesh
assert.equal(quad.indices.length,6)
assert.equal(quad.positions.length,12)
assert.equal(quad.uv,undefined)

// A fan about vertex 1 would cross the re-entrant corner of this YZ outline.
const concave = 'v 0 0 0\nv 0 3 0\nv 0 3 3\nv 0 2 1\nv 0 0 3\n'
for (const sign of [1,-1]) {
  const {mesh:{positions:p, indices:t}} = parseOBJ(concave + (sign > 0 ? 'f 1 2 3 4 5' : 'f 5 4 3 2 1'))
  assert.equal(t.length,9)
  let area = 0
  for (let i = 0; i < t.length; i += 3) {
    const a = 3*t[i], b = 3*t[i+1], c = 3*t[i+2]
    const twice = (p[b+1]-p[a+1])*(p[c+2]-p[a+2]) - (p[b+2]-p[a+2])*(p[c+1]-p[a+1])
    assert(twice*sign > 0)
    area += twice / 2
  }
  assert.equal(area,6*sign)
}

for (const record of ['f 0 2 3','f -5 1 2','f 1/0 2 3','f 1/1/4 2 3','f 1 2','f 1 2 2','v 0 NaN 0'])
  assert.throws(() => parseOBJ(square+record), /OBJ line/)
assert.throws(() => parseOBJ(square),/no triangle/)
for (const unitScale of [0,-1,Infinity,NaN,'1']) {
  assert.throws(() => parseOBJ(obj,{unitScale}), /unitScale/)
  await assert.rejects(parseGLB(fabricGLB(),{unitScale}), /unitScale/)
}
await assert.rejects(loadFabricModel(new File([obj], 'sheet.fbx')), /obj or .glb/)
await assert.rejects(loadFabricModel('https://example.invalid/cloth.obj'), /local/)

// Both rig types have the same analytical world-space trajectory. Test
// endpoints, reverse seeks, clip changes and the rest data independently.
const restPose = [-.5,-.5,0, .5,-.5,0, .5,.5,0, -.5,.5,0]
for (const skin of [false,true]) {
  const buffer = fabricGLB({skin})
  const {name,mesh,clips} = await loadFabricModel({name:'cloth.glb',arrayBuffer:async () => buffer}, {unitScale:2})
  assert.equal(name,'cloth.glb')
  assert.deepEqual(mesh.positions,new Float32Array(restPose.map(v => 2*v)))
  assert.deepEqual(mesh.uv,local.mesh.uv)
  assert.deepEqual(mesh.indices,local.mesh.indices)
  assert.deepEqual(clips.map(c => [c.name,c.duration,c.loop,c.vertexCount]), [['Lift',2,false,4],['Rise',2,false,4]])
  const rest = mesh.positions.slice(), out = new Float32Array(12)
  for (const [i,time] of [[0,0],[0,.5],[0,2],[0,1],[1,1],[0,3],[1,-1],[1,2],[0,1.25],[0,0]]) {
    const s = Math.max(0,Math.min(time,2))
    const expected = rest.slice()
    for (let j = 0; j < 4; j++) {
      if (i === 0) {
        expected[3*j] += .5*s
        expected[3*j+2] += [.125,.25,.375,.125][j]*s
      } else expected[3*j+1] += .5*s
    }
    out.fill(NaN)
    clips[i].sample(time,rest,out)
    assert.deepEqual(out,expected)
  }
  assert.deepEqual(rest,mesh.positions)
  const [clip] = clips
  clip.assertMesh({positions:rest,indices:mesh.indices.slice()})
  assert.throws(() => clip.assertMesh({...mesh,indices:mesh.indices.slice().reverse()}), /topology/)
  assert.throws(() => clip.sample(0,rest,mesh.positions),/overwrite/)
  assert.throws(() => clip.sample(0,rest,rest),/overwrite/)
  assert.throws(() => clip.sample(NaN,rest,out),/finite/)
  assert.throws(() => clip.sample(0,rest,new Float32Array(3)),/matching/)
  rest[2] = 123
  assert.throws(() => clip.sample(0,rest,out),/matching/)
}

const variant = edit => fabricGLB({edit})
// A single t=0 pose is a valid animation track, but has no playback range.
const staticKeys = await parseGLB(variant(json => {
  for (const clip of json.animations) for (const key of clip.samplers) {
    json.accessors[key.input].count = json.accessors[key.output].count = 1
    json.accessors[key.input].max = [0]
  }
}))
assert.equal(staticKeys.clips.length, 0)
assert.deepEqual([...staticKeys.mesh.positions], restPose)

// Same vertex data in two indexed material primitives must stay connected.
// The same XYZ with distinct UV or morph accessors is a separate panel.
function splitPrimitive(json) {
  const prim = json.meshes[0].primitives[0], original = json.accessors[prim.indices]
  original.count = 3
  const second = {...prim, indices:json.accessors.push({...original,byteOffset:6})-1}
  json.meshes[0].primitives.push(second)
  return second
}
for (const skin of [true,false]) {
  const split = await parseGLB(fabricGLB({skin, edit:splitPrimitive}))
  assert.deepEqual([...split.mesh.indices],[0,1,2,0,2,3])
  assert.deepEqual([...split.mesh.positions],restPose)
  const out = new Float32Array(12)
  split.clips[0].sample(2,split.mesh.positions,out)
  assert.equal(out[8],.375)
}
const glbSeam = await parseGLB(variant(json => {
  const second = splitPrimitive(json)
  const other = json.accessors.push({...json.accessors[1]})-1
  second.attributes = {...second.attributes, TEXCOORD_0:other}
}))
assert.deepEqual([...glbSeam.mesh.indices],[0,1,2,3,4,5])
const mirrored = await loadFabricModel(new Blob([variant(json => {
  delete json.animations
  delete json.meshes[0].primitives[0].attributes.TEXCOORD_0
  json.nodes.push({mesh:0,scale:[-1,1,1],translation:[2,0,0]})
  json.scenes[0].nodes.push(2)
})]))
assert.deepEqual(mirrored.clips,[])
assert.equal(mirrored.mesh.uv,undefined)
assert.deepEqual([...mirrored.mesh.indices],[0,1,2, 0,2,3, 4,6,5, 4,7,6])
assert.deepEqual([...mirrored.mesh.positions.slice(12,15)],[2.5,-.5,0])
const unindexed = await parseGLB(variant(json => {
  const primitive = json.meshes[0].primitives[0]
  delete primitive.indices
  for (const id of [0,1,3]) json.accessors[id].count = 3
}))
assert.deepEqual([...unindexed.mesh.indices],[0,1,2])

const fetchOriginal = globalThis.fetch
let requests = 0
try {
  globalThis.fetch = () => { requests++; throw new Error('Unexpected network request') }
  const {mesh} = await parseGLB(variant(json => {
    json.meshes[0].primitives[0].material = 0
    json.images = [{uri:'https://example.invalid/image.png'}]
    json.textures = [{source:0}]
    json.materials = [{pbrMetallicRoughness:{baseColorTexture:{index:0}}}]
  }))
  assert.deepEqual([...mesh.positions],restPose)
  await assert.rejects(parseGLB(variant(json => {json.buffers[0].uri = 'other.bin'})),/External/)
  assert.equal(requests,0)
} finally {
  globalThis.fetch = fetchOriginal
}
await assert.rejects(parseGLB(fabricGLB().slice(0,-1)),/header/)
await assert.rejects(parseGLB(new ArrayBuffer(4)),/header/)
await assert.rejects(parseGLB(variant(json => {json.scenes[0].nodes = []})),/no triangle/)
await assert.rejects(parseGLB(variant((json,bytes) => {bytes[json.bufferViews[2].byteOffset] = 9})),/index outside/)
console.log('Fabric import passed: OBJ seams, polygon winding, units, GLB nodes, morphs, skinning, seeks and offline loading')
