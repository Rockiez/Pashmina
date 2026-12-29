import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as T from 'three/webgpu'
import { Lens } from '../src/lens.js'
import { createPicker } from '../src/pick.js'

let hits=0,misses=0,overlaps=0,backs=0
function compare(mesh,pick,ray){
  const all=ray.intersectObject(mesh,false),expected=all[0],actual=pick(ray)
  if(!expected){
    assert.equal(actual,undefined)
    misses++
    return
  }
  hits++
  if(all.some(h=>h.distance>expected.distance+.001))overlaps++
  if(expected.face.normal.dot(expected.normal)<0)backs++
  assert.equal(actual.object,mesh)
  assert.equal(actual.faceIndex,expected.faceIndex)
  assert.equal(actual.distance,expected.distance)
  for(const key of ['point','normal','uv'])assert.deepEqual(actual[key],expected[key],key)
  assert.deepEqual(actual.face.normal,expected.face.normal)
  return actual
}

// Fold a strip back over itself so the near layer comes last in index order.
// The centre and corners also exercise ties on shared edges and vertices.
const material=new T.MeshBasicMaterial({side:T.DoubleSide})
const strip=new T.PlaneGeometry(2,2,3,1)
for(let j=0;j<2;j++)for(let i=0;i<=3;i++){
  strip.attributes.position.setXYZ(j*4+i,i===0||i===3?-1:1,1-2*j,i<2?0:1)
}
strip.computeVertexNormals()
const fold=new T.Mesh(strip,material),pickFold=createPicker(fold,3,1)
for(const [x,y] of [[0,0],[-1,1],[1,-1],[0,1],[.2,-.3],[-1.001,0]]){
  const ray=new T.Raycaster(new T.Vector3(x,y,3),new T.Vector3(0,0,-1))
  const near=compare(fold,pickFold,ray)
  if(x>=-1)assert.equal(near.point.z,1)
  ray.near=2.5
  const far=compare(fold,pickFold,ray)
  if(x>=-1)assert.equal(far.point.z,0)
}
// Oblique views can make either in-plane axis dominate the local ray.
for(const dir of [[-1,0,0],[0,-3,-1],[0,3,1]]){
  const d=new T.Vector3(...dir).normalize()
  const o=new T.Vector3(0,0,1).addScaledVector(d,-4)
  assert(compare(fold,pickFold,new T.Raycaster(o,d)))
  compare(fold,pickFold,new T.Raycaster(o,d,0,1))
}

const binary=await readFile(new URL('../public/wind.wasm',import.meta.url))
const {instance:{exports:api}}=await WebAssembly.instantiate(binary,{env:{abort(){throw Error('WASM abort')}}})
for(const [nx,ny,width,height] of [[144,72,390,844],[216,104,1440,900]]){
  const g=new T.PlaneGeometry(1,1,nx,ny)
  const count=g.attributes.position.array.length,ptr=api.__new(count*4,1)
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(api.memory.buffer,ptr,count),3))
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++)g.attributes.uv.setY(j*(nx+1)+i,j/ny)
  const idx=g.index.array
  for(let k=0;k<idx.length;k+=3)[idx[k+1],idx[k+2]]=[idx[k+2],idx[k+1]]
  g.boundingSphere=new T.Sphere(new T.Vector3(),7)
  const mesh=new T.Mesh(g,material),pick=createPicker(mesh,nx,ny)
  const camera=new T.PerspectiveCamera(35,1,.1,32),lens=new Lens(camera,mesh,nx,ny)
  lens.resize(width,height)
  const rays=[]
  for(const [time,flight,detail] of [[1,0,0],[5.2,1,0],[7.3,0,1],[12.91,.4,.5]]){
    const cue=api.shape(ptr,nx,ny,time,flight,detail)
    lens.compose(1/60,cue,flight,detail)
    g.computeVertexNormals()
    mesh.updateMatrixWorld()
    rays.length=0
    for(let j=-2;j<=2;j++)for(let i=-4;i<=4;i++){
      const ray=new T.Raycaster()
      ray.setFromCamera(new T.Vector2(i/4,j/2),camera)
      compare(mesh,pick,ray)
      rays.push(ray)
    }
  }
  if(process.argv.includes('--bench')){
    function timePerRay(fn){
      for(const ray of rays)fn(ray)
      const start=performance.now()
      for(let i=0;i<10;i++)for(const ray of rays)fn(ray)
      return (performance.now()-start)/(10*rays.length)
    }
    const baseline=timePerRay(ray=>ray.intersectObject(mesh,false)[0])
    const optimized=timePerRay(pick)
    console.log(nx+'×'+ny,'ms/pick',baseline.toFixed(3),'→',optimized.toFixed(3))
  }
}
assert(hits && misses && overlaps && backs)
console.log('Raycaster parity',{hits,misses,overlaps,backs})
