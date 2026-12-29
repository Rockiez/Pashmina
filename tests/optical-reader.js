import * as T from 'three/webgpu'
import { LENGTH, WIDTH, MM } from '../materials/cashmere/dimensions.js'
const v=()=>new T.Vector3()
const clamp=(x,m,n)=>Math.min(n,Math.max(m,x))

// Remember a triangle and its barycentric coordinates. shell.js may add
// knots at the rolled lip, so linear rest UV alone does not name a point
// on the physical roundover. Keep that exact physical point through folds.
export function identify(s,x=.5,y=.5){
  const hit=s.contact(x,y)
  if(!hit)return null
  const m=s.cloth.userData.coat
  const k=hit.faceIndex*3
  const ids=m.mesh.geometry.index.array.slice(k,k+3)
  const tri=new T.Triangle(...Array.from(ids,i=>v().fromArray(m.position,3*i)))
  const local=m.mesh.worldToLocal(hit.point.clone())
  const bary=tri.getBarycoord(local,v())
  if(!bary)return null
  return {ids:[...ids],weights:bary.toArray(),uv:hit.uv.toArray(),back:hit.back}
}
export function project(s,point,visible=true){
  if(!point)return null
  const m=s.cloth.userData.coat
  if(point.ids.some(j=>j>=2*m.count))s.contact(.5,.5) // refresh displaced rim on CPU
  const world=v()
  point.ids.forEach((id,i)=>world.addScaledVector(v().fromArray(m.position,3*id),point.weights[i]))
  m.mesh.localToWorld(world)
  const screen=world.clone().project(s.camera)
  const x=(screen.x+1)/2,y=(1-screen.y)/2
  if(x<0||x>=1||y<0||y>=1||Math.abs(screen.z)>1)return null
  const hit=visible?s.contact(x,y):null
  return {x,y,visible:!visible||!!hit&&hit.point.distanceTo(world)*MM<.035}
}
export function align(a,b){
  if(!a.cloth.matrixWorld.equals(b.cloth.matrixWorld)||
     !a.camera.matrixWorld.equals(b.camera.matrixWorld)||
     !a.camera.projectionMatrix.equals(b.camera.projectionMatrix)||
     a.lens.focus!==b.lens.focus||a.lens.aperture!==b.lens.aperture)
    throw Error('机位或焦点偏移，停止比较')
}
export async function readLinear(scene,at=null){
  const {renderer,render}=scene
  const t=render.linearTarget,w=t.width,h=t.height
  const gl=renderer.backend.isWebGLBackend
  const sizeX=at?32:w,sizeY=at?5:h
  const x=at?clamp(Math.floor(at.x*w)-16,0,w-sizeX):0
  const y=at?clamp(Math.floor(at.y*h)-2,0,h-sizeY):0
  const src=await renderer.readRenderTargetPixelsAsync(t,x,gl?h-y-sizeY:y,sizeX,sizeY)
  if(src.length!==sizeX*sizeY*4)throw Error('回读尺寸不符')
  const convert=src.BYTES_PER_ELEMENT===2?T.DataUtils.fromHalfFloat:v=>v
  const offset=(u,v)=>4*(u-x+(gl?sizeY-1-(v-y):v-y)*sizeX)
  function sample(p){
    const px=Math.floor(w*p.x),py=Math.floor(h*p.y)
    let sum=0,n=0
    for(let j=Math.max(y,py-2);j<=Math.min(y+sizeY-1,py+2);j++)
      for(let i=Math.max(x,px-2);i<=Math.min(x+sizeX-1,px+2);i++){
        const k=offset(i,j)
        sum+=.2126*convert(src[k])+.7152*convert(src[k+1])+.0722*convert(src[k+2])
        n++
      }
    return n?sum/n:null
  }
  return {src,offset,convert,sample,w,h}
}
export function differences(a,b,ctx,gain){
  const {w,h}=a,frame=ctx.createImageData(w,h),p=frame.data
  let peak=0,sum=0
  const decode=a.convert
  for(let i=0;i<h;i++){
    const start=a.offset(0,i),other=b.offset(0,i)
    for(let j=0;j<4*w;j+=4){
      const dst=4*i*w+j
      for(let c=0;c<3;c++){
        const d=Math.abs(decode(a.src[start+j+c])-decode(b.src[other+j+c]))
        peak=Math.max(peak,d)
        sum+=d
        p[dst+c]=255*Math.min(1,d*gain)
      }
      p[dst+3]=255
    }
  }
  ctx.putImageData(frame,0,0)
  return {peak,mae:sum/(3*w*h)}
}
export function strokeAt(s,x,y,dx,dy,dt,paired){
  const hit=s.contact(x,y)
  if(!hit)return
  const factor=s.lens.unitsPerPixel(hit.point.z)
  s.brush.stroke(hit,dx*factor,dy*factor,true,dt)
  paired?.brush.stroke(hit,dx*factor,dy*factor,true,dt)
}
export const gesture=(s,t,dt=1/60,origin=14.1,back=true)=>{
  const dur=.50,p=(t-origin)/dur
  if(p<0||p>=1)return
  const travel=15.8,uv={x:(s.lens.inspect?.u??.5)+(p-.5)*travel/(LENGTH*MM),
    y:(1.4+.55*Math.cos(Math.PI*p))/(WIDTH*MM)}
  // Trace a 15.8 mm brush stroke along the same material coordinate.
  // It continues outside the 15 mm crop at both ends, like a fingertip.
  s.brush.stroke({uv,back},travel*dt/(dur*MM),-.55*Math.PI*Math.sin(Math.PI*p)*dt/(dur*MM),true,dt)
}
export function deformation(s){
  let min=0,max=0,count=0,area=0
  for(const h of s.brush.height){
    min=Math.min(min,h)
    max=Math.max(max,h)
    if(Math.abs(h)>1e-7)count++
    area+=Math.abs(h)
  }
  return {min:min*MM,max:max*MM,area:area*MM,count,active:s.brush.active}
}
