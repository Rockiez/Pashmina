import { readFileSync } from 'node:fs'
import { CAMERA_DISTANCE } from '../materials/cashmere/dimensions.js'
import { pixelsPerUnit as unit } from './air-poses.mjs'
import { centreX, centreY, track } from './travel.mjs'

// Rasterise the actual projected triangle surface in the measuring window.
// Occluded layers count once. Loose hairs, fringe and depth of field are
// excluded from both the silhouette and its centroid.
export function measure(p,nx,ny) {
  const width=136,height=200, grid=new Uint8Array(width*height)
  const xx=new Float64Array(p.length/3),yy=new Float64Array(p.length/3)
  let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity
  for(let i=0;i<xx.length;i++){
    const q=unit/(1-p[i*3+2]/CAMERA_DISTANCE)
    const x=centreX+p[i*3]*q,y=centreY-p[i*3+1]*q
    xx[i]=x;yy[i]=y
    x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1)
  }
  function triangle(i,j,k) {
    const x=xx[i],y=yy[i],u=xx[j]-x,v=yy[j]-y,s=xx[k]-x,t=yy[k]-y
    const left=Math.ceil(Math.min(x,xx[j],xx[k])),right=Math.max(x,xx[j],xx[k])
    const top=Math.ceil(Math.min(y,yy[j],yy[k])),bottom=Math.max(y,yy[j],yy[k])
    const det=u*t-v*s
    if(det===0) return
    for(let b=top;b<=bottom;b++)for(let a=left;a<=right;a++){
      const m=((a-x)*t-(b-y)*s)/det,n=((b-y)*u-(a-x)*v)/det
      if(m>=0&&n>=0&&m+n<=1&&a>=0&&a<width&&b>=0&&b<height)grid[b*width+a]=1
    }
  }
  const stride=nx+1
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++) {
    const a=j*stride+i
    triangle(a,a+1,a+stride)
    triangle(a+stride+1,a+stride,a+1)
  }
  let area=0,sx=0,sy=0
  const bands=Array.from({length:7},()=>[])
  for(let z=0;z<grid.length;z++)if(grid[z]){
    const x=z%width,y=z/width|0
    sx+=x;sy+=y;area++
    bands[Math.min(6,Math.floor((y-y0)*7/(y1-y0)))].push(x)
  }
  return {left:x0,right:x1,top:y0,bottom:y1,x:sx/area,y:sy/area,area,
    bands:bands.map(xs=>xs.length?[xs.reduce((x,y)=>x+y)/xs.length,Math.max(...xs)+1-Math.min(...xs),xs.length*7/(y1-y0)]:null)}
}
export async function measureSequence(file=new URL('../public/wind.wasm',import.meta.url),nx=144,ny=72) {
  const {instance:{exports:wasm}}=await WebAssembly.instantiate(
    readFileSync(file),{env:{abort(){throw Error('Wind simulation aborted')}}})
  const count=(nx+1)*(ny+1)*3,ptr=wasm.__new(count*4,1),points=new Float32Array(wasm.memory.buffer,ptr,count)
  return track.map(({index})=>{
    wasm.shape(ptr,nx,ny,index/30,0,0)
    return measure(points,nx,ny)
  })
}
export const channels={
  top:p=>p.top,bottom:p=>p.bottom,height:p=>p.bottom-p.top,width:p=>p.right-p.left,
  x:p=>p.x,y:p=>p.y,area:p=>p.area
}
const avg=xs=>xs.reduce((a,b)=>a+b)/xs.length
export function compare(poses){
  const scores={}
  for(const [key,f] of Object.entries(channels)) {
    const src=track.map(f),sim=poses.map(f),a=avg(src),b=avg(sim)
    const d=src.map((x,i)=>Math.abs(x-sim[i]))
    const corr=avg(src.map((x,i)=>(x-a)*(sim[i]-b)))/Math.sqrt(avg(src.map(x=>(x-a)**2))*avg(sim.map(x=>(x-b)**2)))
    scores[key]={corr,mae:avg(d),src:a,sim:b,peak:d.indexOf(Math.max(...d))}
  }
  return scores
}
