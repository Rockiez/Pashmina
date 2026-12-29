import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as T from 'three/webgpu'
import { Lens } from '../src/lens.js'
import { advancePose, LOOP_SECONDS } from '../src/timing.js'

const nx=216,ny=104,frames=900,fps=60
const dt=1/fps
// Fixed material samples in the 1920 x 1080 close-up, including points
// passing behind folds and outside the crop. Compare like with like through
// the turn. Visibility changes would otherwise contaminate acceleration.
async function record(file,live=false) {
  const {instance:{exports:wasm}}=await WebAssembly.instantiate(await readFile(file),
    {env:{abort(){throw Error('Wind simulation aborted')}}})
  const count=(nx+1)*(ny+1)*3
  const ptr=wasm.__new(count*4,1),p=new Float32Array(wasm.memory.buffer,ptr,count)
  const geo=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(p,3))
  const cloth=new T.Mesh(geo), camera=new T.PerspectiveCamera(35,1,.1,32)
  const lens=new Lens(camera,cloth,nx,ny)
  lens.resize(1920,1080)
  const views=[],clip=new T.Matrix4(),point=new T.Vector3()
  for(let k=0;k<(live?LOOP_SECONDS*fps:frames);k++){
    const cue=wasm.shape(ptr,nx,ny,live?advancePose(0,k*dt):k*dt,0,0)
    lens.compose(dt,cue,0,0)
    cloth.updateMatrix()
    clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(cloth.matrix)
    const view=[]
    for(let j=0;j<=ny;j+=4)for(let i=0;i<=nx;i+=6) {
      const a=(j*(nx+1)+i)*3
      point.fromArray(p,a).applyMatrix4(clip)
      view.push(point.x*960,point.y*540)
    }
    views.push(view)
  }
  return views
}
function signs(points,step){
  const frames=points.length
  const read=k=>points[(k+frames)%frames]
  const speed=[],acc=[],jerk=[]
  for(let k=0;k<frames;k++){
    const a=read(k-2*step),b=read(k-step),c=read(k),d=read(k+step),e=read(k+2*step)
    let v=0,h=0,z=0
    for(let j=0;j<c.length;j++){
      v+=((d[j]-b[j])*.5)**2
      h+=(d[j]+b[j]-2*c[j])**2
      z+=((e[j]-a[j])*.5+b[j]-d[j])**2
    }
    speed.push(Math.sqrt(v*2/c.length));acc.push(Math.sqrt(h*2/c.length));jerk.push(Math.sqrt(z*2/c.length))
  }
  const rms=xs=>Math.sqrt(xs.reduce((sum,x)=>sum+x*x,0)/xs.length)
  return {slow:Math.min(...speed),fast:Math.max(...speed),speed:rms(speed),acc:rms(acc),jerk:rms(jerk),peakAcc:Math.max(...acc),peakJerk:Math.max(...jerk)}
}
const files=process.argv.slice(2)
const compare=files.length>1
if(!files.length)files.push('public/wind.wasm')
for(const file of files){
  const p=await record(file)
  for(const stride of [1,6]){
    const s=signs(p,stride)
    console.log(file,Math.round(stride*1000/fps)+'ms',Object.fromEntries(Object.entries(s).map(([k,v])=>[k,+v.toFixed(4)])))
    assert(s.slow>0 && Number.isFinite(s.jerk))
    // Budgets for the moving near view above, in pixels per 60 Hz step.
    // Multiple files are useful for comparing against older, jerkier takes.
    if(!compare && stride===1){
      assert(s.slow>1.3 && s.fast<8.5, 'A stall or rush in the close-up')
      assert(s.acc<.25 && s.jerk<.065, 'Abrupt change in cloth velocity')
    }
  }
}
if(!compare){
  const live=await record(files[0],true)
  const liveStep=signs(live,1)
  const sourceStep=signs(live,2)
  const rate=liveStep.speed/sourceStep.speed
  const acceleration=liveStep.acc/sourceStep.acc
  console.log('Rendered 60 Hz close-up, pixels/frame',liveStep.speed.toFixed(3),'relative speed',rate.toFixed(4),'relative acceleration',acceleration.toFixed(4))
  assert(Math.abs(rate-.5)<.01,'Apparent fabric speed no longer halves at the default lens')
  assert(liveStep.slow>.65 && liveStep.fast<4.25,'Stall or lurch in the slower flight')
  assert(acceleration<.4,'Slower flight still changes speed abruptly')
}
