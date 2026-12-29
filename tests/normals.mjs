import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PlaneGeometry } from 'three/webgpu'
import { pressurePath } from './air-path.mjs'

async function load(path) {
  const {instance}=await WebAssembly.instantiate(await readFile(path),
    {env:{abort(){throw Error('Wind simulation aborted')}}})
  return instance.exports
}

const wind=await load(new URL('../public/wind.wasm',import.meta.url))
const kernel=process.argv[2] ? await load(process.argv[2]) : wind
for(const [nx,ny] of [[144,72],[216,104]]){
  const geo=new PlaneGeometry(1,1,nx,ny)
  // Use the renderer's bottom-up winding and Three's indexed implementation.
  const idx=geo.index.array
  for(let k=0;k<idx.length;k+=3) [idx[k+1],idx[k+2]]=[idx[k+2],idx[k+1]]
  const {position,normal}=geo.attributes
  const bytes=position.array.byteLength
  const source=wind.__new(bytes,1)
  const ptr=kernel===wind ? source : kernel.__new(bytes,1)
  const out=kernel.__new(bytes,1)
  const pose=new Float32Array(wind.memory.buffer,source,bytes/4)
  const input=new Float32Array(kernel.memory.buffer,ptr,bytes/4)
  const got=new Uint32Array(kernel.memory.buffer,out,bytes/4)
  const expected=new Uint32Array(normal.array.buffer)
  const brush=pressurePath(nx,ny,pose)
  function check(label){
    position.array.set(pose)
    if(kernel!==wind) input.set(pose)
    geo.computeVertexNormals()
    kernel.normals(ptr,out,nx,ny)
    assert.deepEqual(got,expected,`${nx}×${ny} ${label}`)
    assert.deepEqual(input,position.array,'Normals changed the cloth positions')
  }
  for(const [t,flight,detail] of [[0,0,0],[3.72,1,0],[7.2,0,1],[11.88,.4,.5],[14.999,.5,0]]){
    wind.shape(source,nx,ny,t,flight,detail)
    check(`t=${t}`)
    brush(t,1/60)
    check(`brushed t=${t}`)
  }
  pose.fill(0)
  check('collapsed triangles')
  console.log(`${nx}×${ny} normals match Three.js byte for byte`)
}
