import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { Brush } from '../src/brush.js'
import { Vector3 } from 'three/webgpu'
const {instance:{exports:wasm}}=await WebAssembly.instantiate(
  await readFile(new URL('../public/wind.wasm',import.meta.url)),{env:{abort(){throw Error('WASM abort')}}})
const nx=144,ny=72,count=(nx+1)*(ny+1)*3
const ptr=wasm.__new(count*4,1), pos=new Float32Array(wasm.memory.buffer,ptr,count)
let checked=0
for (const [loop,wave] of [[0,0],[1,0],[0,1],[.5,0],[.5,.5],[0,.5]]) {
  for (let i=0;i<100;i++){
    wasm.shape(ptr,nx,ny,i*.231,loop,wave)
    assert(pos.every(Number.isFinite))
    for(let u=0;u<=nx;u+=12){
      let arc=0
      for(let v=1;v<=ny;v++){
        const k=((nx+1)*v+u)*3, p=k-3*(nx+1)
        arc+=Math.hypot(pos[k]-pos[p],pos[k+1]-pos[p+1],pos[k+2]-pos[p+2])
      }
      assert(Math.abs(arc-WIDTH)<.001)
    }
    for(let v=0;v<=ny;v+=8){
      let arc=0
      for(let u=1;u<=nx;u++){
        const k=((nx+1)*v+u)*3
        arc+=Math.hypot(pos[k]-pos[k-3],pos[k+1]-pos[k-2],pos[k+2]-pos[k-1])
      }
      assert(Math.abs(arc/LENGTH-1)<.006,'Rolling up must preserve the length of the actual cloth')
    }
    checked++
  }
}

// Inspect the shawl before its camera transform. A rotating, flat rectangle
// would change its projected shape but could never pass these checks.
function drapeAt(time){
  wasm.shape(ptr,nx,ny,time,0,0)
  const centre=Array.from({length:nx+1},(_,i)=>{
    const p=[0,0,0]
    for(let j=0;j<=ny;j++){
      const k=3*(j*(nx+1)+i)
      for(let a=0;a<3;a++)p[a]+=pos[k+a]/(ny+1)
    }
    return p
  })
  let angle=0,previous
  for(let i=1;i<=nx;i++){
    const [x,y]=centre[i], [u,v]=centre[i-1]
    const direction=Math.atan2(y-v,x-u)
    if(i>1){
      const delta=direction-previous
      angle+=Math.atan2(Math.sin(delta),Math.cos(delta))
    }
    previous=direction
  }
  const [dx,dy,dz]=centre[nx].map((value,k)=>value-centre[0][k])
  return {span:Math.hypot(dx,dy),depth:Math.abs(dz),turn:Math.abs(angle)*180/Math.PI,
    head:centre[0][1],belly:centre[nx/2][1],tail:centre[nx][1],
    mean:centre.reduce((acc,p)=>acc+p[1],0)/centre.length}
}
// Follow material points, not just the outline. The first reversal lifts
// one end while the other and the middle keep descending. The next gust
// raises the middle above two hanging ends, then the long tail falls free.
const suspended=drapeAt(2), gathering=drapeAt(3.5), bundle=drapeAt(4)
const lifted=drapeAt(5.5), aloft=drapeAt(7.8), long=drapeAt(10.9), gusted=drapeAt(12.5)
assert(suspended.span>4 && long.span>5.1,'A long open pose must return after gathering')
assert(gathering.head<suspended.head-1 && gathering.tail>suspended.tail+.8,
  'The two ends must move in opposite directions as the wind reaches the tail')
assert(bundle.span<suspended.span*.48 && bundle.depth>5,'The fold must occupy depth without stretching')
assert(lifted.turn>140 && lifted.belly>2+Math.max(lifted.tail,lifted.head),
  'The rising canopy must fold over both suspended ends')
assert(aloft.mean>gathering.mean+2.25,'The whole shawl should rise in world space')
assert(gusted.tail>long.tail+2.2 && gusted.head>long.head-1.4 && gusted.belly<gusted.tail-.6,
  'The long end should turn up ahead of the other end')

// A moving finger presses the nap, with no tether to the base animation.
const brush=new Brush(nx,ny)
const normal=new Vector3(0,0,1)
const contact={uv:{x:.58,y:.2},normal,face:{normal}}
function step(dt) {
  wasm.shape(ptr,nx,ny,1,0,0)
  brush.apply(dt,pos)
  assert(pos.every(Number.isFinite))
}
step(0)
const baseline=pos.slice()
function change(){
  let max=0
  for(let i=0;i<count;i++)max=Math.max(max,Math.abs(pos[i]-baseline[i]))
  return max
}
brush.stroke(contact,.2,.1,false,.016)
step(.016)
assert(brush.active && change()>0 && change()<.001, 'A brush should ease into the surface')
let stretch=0
const span=(i,d)=>Math.hypot(pos[i+d]-pos[i],pos[i+d+1]-pos[i+1],pos[i+d+2]-pos[i+2])
for(let k=0;k<60;k++){
  brush.stroke(contact,7,-2,true,.025)
  step(.025)
  // The old nap-only contact was limited to .0053. This deeper press
  // lifts two creases too, but still fits under one percent of the width.
  assert(change()<=.0215,'A press exceeded the fingertip depth')
  for(let y=0;y<=ny;y++)for(let x=0;x<=nx;x++){
    const i=3*(y*(nx+1)+x)
    const u=(x/nx-contact.uv.x)*LENGTH,v=(y/ny-contact.uv.y)*WIDTH
    if(u*u+v*v>.29*.29){
      assert(pos[i]===baseline[i] && pos[i+1]===baseline[i+1] && pos[i+2]===baseline[i+2],
        'A press displaced the rest of the shawl')
    }
    if(x<nx)stretch=Math.max(stretch,Math.abs(span(i,3)*nx/LENGTH-1))
    if(y<ny)stretch=Math.max(stretch,Math.abs(span(i,(nx+1)*3)*ny/WIDTH-1))
  }
}
assert(change()>.008 && stretch<.03,'A fingertip must dent the fabric without stretching it')
for(let i=0;i<60;i++)step(.025)
assert(!brush.active && change()===0,'The brushed surface should fully recover')

for(const [view,detail] of [[0,0],[1,0],[0,1],[.3,.4]]){
  const frame=t=>{
    wasm.shape(ptr,nx,ny,t,view,detail)
    return pos.slice()
  }
  const left=frame(15-1/240), seam=frame(0), right=frame(1/240)
  assert.deepEqual(seam,frame(15))
  assert.deepEqual(frame(4.125),frame(19.125))
  let speed=0,error=0
  for(let i=0;i<count;i++){
    speed+=(right[i]-left[i])**2
    error+=(right[i]+left[i]-2*seam[i])**2
  }
  assert(speed>0 && Math.sqrt(error/speed)<.025,'The loop should keep moving with matching velocity')
}
console.log(checked+' poses passed yarn length and finite-coordinate checks. Lift, curl, surface contact, recovery and 15 s seam passed.')
