// A one-metre square in XY. The nested translations cancel in the rest pose.
// Runs in a browser too, so the file picker and the CPU tests use the same bytes.
export function fabricGLB({skin = false, edit} = {}) {
  const bytes = [], accessors = [], bufferViews = []
  function add(array, type, extra = {}) {
    while (bytes.length % 4) bytes.push(0)
    const bufferView = bufferViews.length
    bufferViews.push({buffer:0, byteOffset:bytes.length, byteLength:array.byteLength})
    bytes.push(...new Uint8Array(array.buffer))
    const componentType = array instanceof Float32Array ? 5126 : 5123
    const count = array.length / ({SCALAR:1, VEC2:2, VEC3:3, VEC4:4})[type]
    accessors.push({bufferView, componentType, type, count, ...extra})
    return accessors.length - 1
  }
  const attributes = {
    POSITION:add(new Float32Array([-.5,-.5,0, .5,-.5,0, .5,.5,0, -.5,.5,0]),
      'VEC3', {min:[-.5,-.5,0], max:[.5,.5,0]}),
    TEXCOORD_0:add(new Float32Array([0,0, 1,0, 1,1, 0,1]), 'VEC2')
  }
  const indices = add(new Uint16Array([0,1,2, 0,2,3]), 'SCALAR')
  const delta = add(new Float32Array([0,0,0, 0,0,.125, 0,0,.25, 0,0,0]),
    'VEC3', {min:[0,0,0], max:[0,0,.25]})
  const input = add(new Float32Array([0,2]), 'SCALAR', {min:[0],max:[2]})
  const lift = add(new Float32Array([.125,-.25,0, .625,-.25,.125]), 'VEC3')
  const weights = add(new Float32Array([0,1]), 'SCALAR')
  const rise = add(new Float32Array([-.125,.25,0, -.125,.75,0]), 'VEC3')
  const nodes = [
    {name:'Parent', translation:[.125,-.25,0], children:[1]},
    {name:'Cloth', mesh:0, translation:[-.125,.25,0]}
  ]
  const json = {
    asset:{version:'2.0'}, scene:0, scenes:[{nodes:[0]}], nodes,
    meshes:[{primitives:[{attributes,indices,targets:[{POSITION:delta}]}]}],
    accessors, bufferViews,
    animations:[
      {name:'Lift', samplers:[{input,output:lift},{input,output:weights}], channels:[
        {sampler:0, target:{node:0,path:'translation'}},
        {sampler:1, target:{node:1,path:'weights'}}
      ]},
      {name:'Rise', samplers:[{input,output:rise}], channels:[
        {sampler:0, target:{node:skin ? 2 : 1,path:'translation'}}
      ]}
    ]
  }
  if (skin) {
    attributes.JOINTS_0 = add(new Uint16Array(16), 'VEC4')
    attributes.WEIGHTS_0 = add(new Float32Array([1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0]), 'VEC4')
    nodes[0].children.push(2)
    nodes[1].skin = 0
    nodes.push({name:'Joint', translation:[-.125,.25,0]})
    json.skins = [{joints:[2]}]
  }
  json.buffers = [{byteLength:bytes.length}]
  edit?.(json, bytes)
  const encoded = new TextEncoder().encode(JSON.stringify(json))
  const length = Math.ceil(encoded.length / 4) * 4
  const binLength = Math.ceil(bytes.length / 4) * 4
  const buffer = new ArrayBuffer(28 + length + binLength)
  const view = new DataView(buffer)
  const u32 = (offset, value) => view.setUint32(offset, value, true)
  u32(0, 0x46546c67)
  u32(4, 2)
  u32(8, buffer.byteLength)
  u32(12, length)
  u32(16, 0x4e4f534a)
  new Uint8Array(buffer, 20, length).fill(32).set(encoded)
  u32(20 + length, binLength)
  u32(24 + length, 0x004e4942)
  new Uint8Array(buffer, 28 + length).set(bytes)
  return buffer
}
