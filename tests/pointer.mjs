import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as T from 'three/webgpu'
import { advancePose } from '../src/timing.js'
import { Lens } from '../src/lens.js'
import { Brush } from '../src/brush.js'
import { createPicker } from '../src/pick.js'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'

const binary=await readFile(new URL('../public/wind.wasm',import.meta.url))
async function setup(nx,ny,width,height){
  const {instance:{exports:api}}=await WebAssembly.instantiate(binary,{env:{abort(){throw Error('WASM abort')}}})
  const elements=(nx+1)*(ny+1)*3
  const address=api.__new(elements*4,1)
  const normalAddr=api.__new(elements*4,1)
  const p=new Float32Array(api.memory.buffer,address,elements)
  const g=new T.PlaneGeometry(1,1,nx,ny)
  g.setAttribute('position',new T.BufferAttribute(p,3))
  g.setAttribute('normal',new T.BufferAttribute(new Float32Array(api.memory.buffer,normalAddr,elements),3))
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++)g.attributes.uv.setY(j*(nx+1)+i,j/ny)
  const idx=g.index.array
  for(let k=0;k<idx.length;k+=3)[idx[k+1],idx[k+2]]=[idx[k+2],idx[k+1]]
  g.boundingSphere=new T.Sphere(new T.Vector3(),7)
  const mesh=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}))
  const camera=new T.PerspectiveCamera(35,1,.1,32)
  const look=new Lens(camera,mesh,nx,ny)
  look.resize(width,height)
  const ray=new T.Raycaster(),mouse=new T.Vector2()
  const brush=new Brush(nx,ny)
  const findHit=createPicker(mesh,nx,ny)
  function frame(t,dt,flight=0,detail=0){
    const cue=api.shape(address,nx,ny,t,flight,detail)
    look.compose(dt,cue,flight,detail)
    if(brush.active)brush.apply(dt,p)
    api.normals(address,normalAddr,nx,ny)
    mesh.updateMatrixWorld()
  }
  function pick(x,y){
    ray.setFromCamera(mouse.set(x*2/width-1,1-y*2/height),camera)
    return findHit(ray)
  }
  function project(){
    const a=new T.Vector3(),mat=new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(mesh.matrix)
    const out=new Float64Array(elements/3*2)
    for(let i=0,j=0;i<elements;i+=3){
      a.fromArray(p,i).applyMatrix4(mat)
      out[j++]=(a.x+1)*width/2
      out[j++]=(1-a.y)*height/2
    }
    return out
  }
  return {brush,frame,pick,look,p,mesh,project}
}

// Compare the *screen-space* result against the same instant without input.
// A mesh-only test would miss rotation applied by the camera or scene.
const w=1440,h=900,nx=216,ny=104
const base=await setup(nx,ny,w,h)
const dt=1/60
const paths=[
  ['hold',1,0,0,942,543], ['brush',1,0,0,942,543],
  ['touch',7.3,0,0,900,450],['touch',5.2,1,0,860,450],
  ['macro',7.3,0,1,780,450],['macro',10.3,0,1,780,450],['macro',14.4,0,1,780,450]
]
const clocks={
  source:(t,elapsed)=>t+elapsed,
  live:advancePose,
  paused:t=>t
}
// Only the motion clock varies. Identical real-time strokes must remain
// local and settle even if the underlying fabric is frozen.
for(const [clock,pose] of Object.entries(clocks))for(const [mode,t,flight,detail,x0,y0] of paths){
  const subject=await setup(nx,ny,w,h), {brush,frame,pick,look}=subject
  frame(t,0,flight,detail)
  let hits=0,peak=0,area=0,signal=0
  const trail=[]
  for(let i=1;i<=46;i++){
    const delta=mode==='hold'?0:mode==='brush'?8:i<=20?9:-9
    const trailX=mode==='hold'?0:mode==='brush'?i*8:9*(i<=20?i:40-i)
    const slant=mode==='brush'?0:.5
    const hit=pick(x0+trailX,y0-slant*trailX)
    if(hit){
      const d=delta*look.unitsPerPixel(hit.point.z)
      brush.stroke(hit,d,d*slant,mode!=='brush',dt)
      trail.push(hit.uv)
      hits++
    }
    const time=pose(t,i*dt)
    frame(time,dt,flight,detail)
    if(i%5!==0 && i!==1)continue
    base.frame(time,dt,flight,detail)
    assert.deepEqual(base.mesh.quaternion.toArray(),subject.mesh.quaternion.toArray(),'Stroke rotated the shawl')
    assert.deepEqual(base.mesh.position.toArray(),subject.mesh.position.toArray(),'Lens followed the fingertip')
    const a=base.project(),b=subject.project()
    let affected=0
    for(let j=0,k=0;j<a.length;j+=2,k++){
      const delta=Math.hypot(a[j]-b[j],a[j+1]-b[j+1])
      if(delta<1e-7)continue
      peak=Math.max(peak,delta)
      const x=(k%(nx+1))/nx,y=Math.floor(k/(nx+1))/ny
      assert(trail.some(uv=>Math.hypot((uv.x-x)*LENGTH,(uv.y-y)*WIDTH)<.311),
        'A stroke shifted fabric outside its contact path')
      affected++
    }
    const heat=brush.trace.texture.image.data.reduce((a,v)=>Math.max(a,Math.abs(v)),0)
    signal=Math.max(signal,heat)
    area=Math.max(area,affected*2/a.length)
  }
  console.log(clock,mode,t,flight,detail,'contacts',hits,'peak',peak.toFixed(3)+'px','patch',(100*area).toFixed(2)+'%','nap',signal)
  if(mode==='hold')assert(peak===0 && signal===0,'Still pressure should leave the flight alone')
  else {
    assert(hits>1 && signal>5 && peak>.001, 'No tactile response under the pointer')
    assert(peak<3 && area<.10,'Contact changed more than a small patch')
  }
  for(let i=0;i<22;i++)frame(pose(t,46*dt+(i+1)*.05),.05,flight,detail)
  base.frame(pose(t,46*dt+22*.05),dt,flight,detail)
  assert(!brush.active)
  assert.deepEqual(subject.p,base.p,'A wake remained after release')
}
