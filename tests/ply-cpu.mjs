// Independent CPU reader of the production half-float atlas. Used for
// projected-solid-angle integration, spectral and motion regressions.
import { DataUtils } from 'three/webgpu'
import { plyAtlas,plyLayout } from '../materials/cashmere/optics/ply-data.js'

const {nx,ny,cx,maxTheta,normAz,fluxAz,sigma,sigmaOffset}=plyLayout
const {width,data}=plyAtlas()
const values=Float32Array.from(data,x=>DataUtils.fromHalfFloat(x))
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x))
const mixed=(a,b,f)=>a.map((v,i)=>v+(b[i]-v)*f)

function sample(x,y){
  const u=Math.floor(x),v=Math.floor(y)
  const at=(i,j)=>values.subarray(4*(i+j*width),4*(i+j*width)+4)
  const row=j=>mixed(Array.from(at(u,j)),at(u+1,j),x-u)
  // The last row may be requested at an integer centre.
  return y===v?row(v):mixed(row(v),row(v+1),y-v)
}

function lobe([px,py,pz,a],[qx,qy,qz,tail]){
  const nx=py*qz-pz*qy,ny=pz*qx-px*qz,nz=px*qy-py*qx
  return (x,y,z)=>tail+a*Math.max(0,x*nx+y*ny+z*nz)*
    Math.exp(-((x*px+y*py+z*pz)**2+(x*qx+y*qy+z*qz)**2))
}

function absorption(knots,s){
  const i=clamp(sigma.findLastIndex(v=>s>=v),0,sigma.length-2)
  const warp=x=>Math.log1p(Math.max(x,0)/sigmaOffset)
  return knots[i]+(knots[i+1]-knots[i])*clamp(
    (warp(s)-warp(sigma[i]))/(warp(sigma[i+1])-warp(sigma[i])))
}

// Hoist all lighting-dependent quantities out of an outgoing-angle sweep.
export function plyResponse({wi,h,multi=true,lobes=4,sigmaA=null}){
  const k=multi?1:0, slot=[2,4,8].indexOf(lobes)
  if(slot<0)throw RangeError('Expected 2, 4 or 8 lobes')
  const flip=h<0?-1:1,sign=wi[2]<0?-1:1
  const theta=Math.asin(clamp(Math.abs(wi[2])))
  const x=clamp(theta/maxTheta)*(nx-1)
  const y=clamp(Math.asin(clamp(Math.abs(h)))*2/Math.PI)*(ny-1)
  const alpha=Math.atan2(wi[0]*flip,Math.max(1e-7,Math.abs(wi[1])+.6*Math.max(0,theta-maxTheta)))
  const c=Math.cos(alpha),s=Math.sin(alpha)
  const azimuth=(left,top,n)=>{
    const w=(n-1)*clamp(.5+alpha/Math.PI)
    const i=Math.min(n-2,Math.floor(w)),u=x+(left+i)*nx,v=y+top*ny
    return mixed(sample(u,v),sample(u+nx,v),w-i)
  }
  const get=j=>{
    const u=x/2+2*cx*(15*k+j),v=y/2+6*ny
    return lobe(sample(u,v),sample(u+cx,v))
  }
  const surface=get(0),high=Array.from({length:lobes},(_,i)=>get(lobes-1+i))
  const [ds,dr,dt,fraction]=azimuth(k*normAz,slot,normAz)
  const [clear,caughtMiss,secondary,residual]=sample(x+(2*fluxAz+k)*nx,5*ny+y)
  const flux={clear,caughtMiss,secondary,residual,surfaceFraction:fraction}
  if(sigmaA!==null){
    const group=j=>azimuth(((4*k+j)%3)*fluxAz,3+Math.floor((4*k+j)/3),fluxAz)
    const r=[...group(0),...group(1)],t=[...group(2),...group(3)]
    const map=f=>typeof sigmaA==='number'?f(sigmaA):sigmaA.map(f)
    flux.reflection=map(x=>absorption(r,x))
    flux.transmission=map(x=>absorption(t,x))
    flux.surfaceFraction=map(x=>clamp(r[0]*fraction/Math.max(1e-8,absorption(r,x))))
  }
  function evaluate(wo){
    const a=wo[0]*flip,b=Math.abs(wo[1]),z=wo[2]*sign
    const rx=c*a-s*b,ry=s*a+c*b,tx=c*a+s*b,ty=s*a-c*b
    let higher=0,forward=surface(tx,ty,z)
    for(const l of high){
      higher+=l(rx,ry,z)
      forward+=l(tx,ty,z)
    }
    return {surfaceReflection:surface(rx,ry,z)/Math.max(ds,1e-8),
      higherReflection:higher/Math.max(dr,1e-8),
      higherTransmission:forward/Math.max(dt,1e-8)}
  }
  return {flux,evaluate}
}

export function plySampler(params){
  const {flux,evaluate}=plyResponse(params)
  return {...flux,...evaluate(params.wo)}
}
