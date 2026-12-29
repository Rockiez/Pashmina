import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CatmullRomCurve3, BufferAttribute, Mesh, PerspectiveCamera, PlaneGeometry, Ray, Vector3 } from 'three/webgpu'
import { Lens, DETAILS } from '../src/lens.js'
import { poseAtTime, presentationTime } from '../src/timing.js'
import { border } from '../src/border.js'
import { MM } from '../materials/cashmere/dimensions.js'

const wasm=readFileSync(new URL('../public/wind.wasm',import.meta.url))
const api=(await WebAssembly.instantiate(wasm,{env:{abort(){throw Error('Flight aborted')}}})).instance.exports
const frames=process.argv.includes('--loop')?1800:90
const a=new Vector3(),b=new Vector3(),c=new Vector3(),d=new Vector3(),q=new Vector3()
const ray=new Ray(),point=new Vector3(),eye=new Vector3()
const opening=new Vector3(),at=new Vector3()
function blocker(position,index){
  for(let k=0;k<index.length;k+=3){
    a.fromBufferAttribute(position,index[k])
    b.fromBufferAttribute(position,index[k+1])
    c.fromBufferAttribute(position,index[k+2])
    if(ray.intersectTriangle(a,b,c,false,q)&&q.distanceToSquared(ray.origin)>(1/MM)**2)return true
  }
}

for(const [nx,ny,w,h] of [[216,104,1920,1080],[144,72,390,844]]){
  const addr=api.__new((nx+1)*(ny+1)*12,1)
  const position=new BufferAttribute(new Float32Array(api.memory.buffer,addr,(nx+1)*(ny+1)*3),3)
  const mesh=new Mesh(new PlaneGeometry(1,1,nx,ny).setAttribute('position',position))
  const camera=new PerspectiveCamera(35,w/h,.1,32)
  const surface=border(mesh.geometry,nx,ny,{thickness:new Float32Array((nx+1)*(ny+1))})
  const knots=Array.from({length:nx+1},()=>new Vector3())
  const curve=new CatmullRomCurve3(knots,false,'catmullrom')
  const lens=new Lens(camera,mesh,nx,ny)
  lens.resize(w,h)
  for(const {name,mode,time,inspect,zoom} of DETAILS){
    const start=presentationTime(time)
    lens.inspect=inspect
    lens.to(zoom)
    lens.zoom=zoom
    let prior,first,maxError=0,maxSpan=0,occluded=0,near=0,maxAngle=0
    for(let f=0;f<=frames;f++){
      const t=poseAtTime(start+30*f/frames)
      const cue=api.shape(addr,nx,ny,t,0,+(mode===2))
      lens.compose(1/60,cue,0,+(mode===2))
      surface.prepare()
      for(let i=0;i<=nx;i++)knots[i].fromBufferAttribute(position,i)
      curve.getPoint(inspect.u,point)
      const actual=surface.geometry.attributes.position
      at.fromBufferAttribute(actual,surface.edge(0,Math.round(inspect.u*surface.span)))
      assert(point.distanceTo(at)*MM<.0002,'Actual rim diverges from the viewfinder')
      point.applyQuaternion(mesh.quaternion).add(mesh.position)
      const depth=camera.position.z-point.z
      assert(Math.abs(depth-lens.focus)<1e-6)
      maxSpan=Math.max(maxSpan,Math.abs(2*MM*depth/camera.projectionMatrix.elements[0]-inspect.mm))
      point.project(camera)
      maxError=Math.max(maxError,Math.hypot(point.x*w,point.y*h)*.5)
      if(!f){first=mesh.quaternion.clone();opening.copy(mesh.position)}
      if(prior)maxAngle=Math.max(maxAngle,mesh.quaternion.angleTo(prior)*180/Math.PI*frames/30)
      prior=mesh.quaternion.clone()
      if(f===frames){
        assert(opening.distanceTo(mesh.position)<.00001)
        assert(first.angleTo(mesh.quaternion)<.00001)
        break
      }
      eye.copy(camera.position).sub(mesh.position).applyQuaternion(prior.invert())
      for(const mm of [0,-12,12]){
        const col=(inspect.u+mm/2137.5)*surface.span,k=Math.floor(col)
        at.fromBufferAttribute(actual,surface.edge(0,k)).lerp(a.fromBufferAttribute(actual,surface.edge(0,k+1)),col-k)
        ray.origin.copy(at)
        ray.direction.subVectors(eye,at).normalize()
        if(blocker(actual,surface.geometry.index.array)){
          if(mm===0)occluded++
          else near++
        }
      }
      prior.copy(mesh.quaternion)
    }
    console.log(nx,name,JSON.stringify({frames,maxError,maxSpan,occluded,near,maxAngle}))
    assert(maxError<.001&&maxSpan<.0001,'Lost the material coordinate or field width')
    assert.equal(occluded,0,'The tracked yarn disappeared behind another fold')
    assert(maxAngle<175,'Fast change in the camera frame')
    lens.releaseStudy()
    for(let j=0;j<360;j++)lens.compose(1/60,time,0,+(mode===2))
    assert.equal(lens.inspect,null)
  }
}
