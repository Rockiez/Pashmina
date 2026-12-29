import assert from 'node:assert/strict'
import {
  BufferAttribute, BufferGeometry, InterleavedBuffer, InterleavedBufferAttribute, PlaneGeometry
} from 'three/webgpu'
import { createFabricMesh, gridIndices } from '../engine/geometry.js'
import { createFabricSurface } from '../engine/surface.js'
import { fabricMaterial, fabricResponse } from '../engine/textile.js'
import { weaveTile } from '../engine/atlas.js'

const triangle = {positions: [0,0,0, 2,0,0, 0,1,0]}
const a = createFabricMesh(triangle)
assert.deepEqual([...a.indices], [0,1,2])
assert.deepEqual([...a.grain], [0,0, 2000,0, 0,1000])
assert.deepEqual([...createFabricMesh({...triangle, uv:[0,0,-7,0,0,6]}).grain], [0,0,-2000,0,0,1000])
const interleaved = new InterleavedBuffer(Float32Array.of(0,0,0,3, 2,0,0,4, 0,1,0,5), 4)
const g = new BufferGeometry()
g.setAttribute('position', new InterleavedBufferAttribute(interleaved, 3, 0))
g.setAttribute('grain', new BufferAttribute(Float32Array.of(4,5,6,7,8,9), 2))
assert.deepEqual([...createFabricMesh(g).grain], [4,5,6,7,8,9])
assert.deepEqual(createFabricMesh(g).positions, a.positions)
assert.equal(createFabricMesh(new PlaneGeometry(.74,.4,17,13)).indices.length, 17*13*6)
assert.throws(() => createFabricMesh({...triangle, indices: [0,1,1]}), /Degenerate/)
for (const indices of [[1,2], [1,2,3], [-1,2,1], [0,.5,2], [0,1,NaN], []]) {
  assert.throws(() => createFabricMesh({...triangle, indices}))
}
assert.throws(() => createFabricMesh({...triangle, grain: [0,1]}))
assert.throws(() => createFabricMesh({positions: [0,1,2,3,4,Infinity,6,7,8]}))
assert.throws(() => createFabricMesh({positions: [0,1,2,3,4,5]}))

// A window in one of two independent layers, both with the same UV set.
const p = [], idx = [], uv = [], perLayer = 36
for (let layer = 0; layer < 2; layer++) {
  const start = layer * perLayer
  for (let y = 0; y <= 5; y++) for (let x = 0; x <= 5; x++) {
    p.push(x, y, layer ? 0 : .01)
    uv.push(x/5, y/5)
  }
  const grid = gridIndices(5, 5)
  for (let k = grid.length - 3; k >= 0; k -= 3) {
    if (!layer && Math.floor(k / 6) === 12) continue
    idx.push(start + grid[k], start + grid[k+1], start + grid[k+2])
  }
}
const model = {positions: p, indices: idx, uv}
const surface = createFabricSurface(model)
assert.equal(surface.triangleCount, 98)
const rest = surface.positions.slice()
const front = surface.pick([1.1,1.1,1], [0,0,-1])
const behind = surface.pick([1.1,1.1,-1], [0,0,1])
const hole = surface.pick([2.49,2.38,1], [0,0,-1])
assert.equal(front.side, 1)
assert.equal(behind.side, -1)
assert.equal(Math.fround(front.point[2]), Math.fround(.01))
assert.equal(behind.point[2], 0)
assert.equal(hole.point[2], 0)
assert.equal(surface.pick([-1,-1,1], [0,0,-1]), null)
assert.throws(() => surface.point({triangle: 1,weights: [1,2,1]}))
assert.throws(() => surface.press({triangle: 98, weights: [0,0,1]}, 1, .01))
assert(surface.press(front, 1.9, .008) >= 4)
assert.notDeepEqual(surface.sample(0, .02), rest)
assert.deepEqual(surface.positions.slice(3*perLayer), rest.slice(3*perLayer))
assert(surface.point(front)[2] < front.point[2])
for (let i=0; i<160; i++) surface.sample(0,.02)
assert.deepEqual(surface.positions,rest)
assert(!surface.touched)
surface.press(behind, 1.5, .003)
surface.sample(0)
assert.deepEqual(surface.positions.slice(0,3*perLayer), rest.slice(0,3*perLayer))
assert(surface.point(behind)[2] > behind.point[2])
const free = { sample(t, rest, out) {
  out.set(rest)
  for (let k=0; k<out.length; k+=3) out[k] += t
} }
surface.setMotion(free)
surface.sample(.2)
assert(Math.abs(surface.point(front)[0]-1.3) < 1e-6)
assert(surface.normals.every((x,i) => x === (i % 3 === 2 ? 1 : 0)))
assert.throws(() => surface.setMotion({sample() {}}), /every coordinate/)
assert.equal(surface.motion, free)
assert.throws(() => surface.setMotion({sample(){},vertexCount:3}), /count/)
assert.throws(() => surface.sample(NaN))
surface.dispose()
assert.throws(() => surface.sample(0), /Disposed/)

const parameters = {weave:'plain', pitchMM:[1,1], color:0xffffff, roughness:.5,
  thicknessMM:1, scattering:1, absorption:1}
for (const weave of ['plain','twill','satin',['10','01']]) {
  const m = fabricMaterial({...parameters,weave}), result = fabricResponse(m)
  assert(result.R + result.T <= 1 && result.T >= result.C && result.R > 0)
  assert.equal(fabricMaterial({...m,color:'#123abc',weft:undefined}).weft, '#123abc')
  const face = weaveTile(m.weave), back = weaveTile(m.weave, true)
  const mean = tex => tex.image.data.filter((_,i) => i%4 === 2).reduce((s,t) => s+t/255,0) / tex.image.width**2
  assert.notDeepEqual(face.image.data, back.image.data)
  if (weave === 'satin') assert(mean(face) > mean(back) + .2)
  else assert(Math.abs(mean(face) - mean(back)) < .05)
  face.dispose()
  back.dispose()
}
const draft = fabricMaterial({...parameters,weave:['100','010','001','011','010','101','010']}).weave
const custom = weaveTile(draft)
assert.equal(custom.image.width, 420)
assert.equal(custom.image.height, 420)
const reverse = weaveTile(['111','010'])
assert.equal(reverse.image.width, 420)
assert.equal(reverse.image.height, 400)
for (const bad of [[],[''],['1','00'],['x1'],['0'.repeat(65)]])
  assert.throws(() => fabricMaterial({...parameters,weave:bad}), /draft/)
custom.dispose()
reverse.dispose()
for (const invalid of [null, undefined, 'wool', 'satin', 'linen', 'denim', 'cashmere', [], { ...parameters, preset:'unknown' }]) {
  assert.throws(() => fabricMaterial(invalid), /material object/)
  assert.throws(() => fabricResponse(invalid), /material object/)
}
for (const key of Object.keys(parameters)) {
  const { [key]: omitted, ...incomplete } = parameters
  assert.throws(() => fabricMaterial(incomplete), undefined, 'missing ' + key)
}
const normalized = fabricMaterial(parameters)
assert.equal(normalized.color,normalized.weft)
assert.equal('preset' in normalized,false)
for(const effect of ['sheen','anisotropy','fuzz','variation','relief','angle']) assert.equal(normalized[effect],0)
assert.deepEqual(fabricMaterial(normalized),normalized)
assert.throws(() => fabricMaterial({...parameters,pitchMM: [1,0]}),/pitchMM/)
assert.throws(() => fabricMaterial({...parameters,color: 'invalid'}),/color/)
console.log('Surface, grain, interleaving, holes, contact, authored weave data and rejection of implicit materials verified.')
