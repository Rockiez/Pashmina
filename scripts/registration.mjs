import { softenTurns } from './inertia.mjs'
import { track, centreX, centreY } from './travel.mjs'
import { pixelsPerUnit as scale } from './air-poses.mjs'
import { CAMERA_DISTANCE as lens } from '../materials/cashmere/dimensions.js'

// Single-view registration has an ambiguity in depth. Estimate the small
// residual lean of each solved pose using the measured bounds. Restrict all
// three angles, smooth them periodically, and never rescale any yarn.
const {sin,cos,max,min,exp}=Math
const packing=6144
function observation(k,n) {
  const t=450*k/n, out={x:0,y:0,w:0,h:0,skew:0}
  let mass=0
  for(let i=Math.floor(t)-4;i<=Math.ceil(t)+4;i++){
    const f=track[(i+450)%450],q=exp(-((i-t)**2)/4)
    const upper=f.bands[1]?.x??f.x, lower=f.bands[5]?.x??f.x
    out.x+=q*((f.left+f.right)*.5-centreX)
    out.y+=q*(centreY-(f.top+f.bottom)*.5)
    out.w+=q*(f.right-f.left)
    out.h+=q*(f.bottom-f.top)
    out.skew+=q*(upper-lower)
    mass+=q
  }
  for(const key of Object.keys(out))out[key]/=mass
  return out
}

function rotate(frame,[yaw,pitch,lean],target,save=false){
  const a=cos(yaw),b=sin(yaw),c=cos(pitch),d=sin(pitch),e=cos(lean),f=sin(lean)
  let l=Infinity,r=-Infinity,t=-Infinity,bt=Infinity
  let xy=0,mx=0,my=0,yy=0
  // A centred initial estimate of the optical axis is adequate for the fit.
  // The more precise translation is solved after registration.
  for(let i=0;i<frame.length;i+=3) {
    const x=frame[i],y=frame[i+1],z=frame[i+2]
    const x1=a*x+b*z,z1=a*z-b*x
    const y2=c*y-d*z1,z2=c*z1+d*y
    const u=e*x1-f*y2,v=f*x1+e*y2
    if(save) {
      if(Math.max(Math.abs(u),Math.abs(v),Math.abs(z2))>32767)throw Error('Quantisation overflow')
      frame[i]=Math.round(u);frame[i+1]=Math.round(v);frame[i+2]=Math.round(z2)
    } else {
      const s=1/(1-z2/(packing*lens))
      const h=(u*(scale/packing)+target.x)*s,k=(v*(scale/packing)+target.y)*s
      l=min(l,h);r=max(r,h);t=max(t,k);bt=min(bt,k)
      xy+=h*k;yy+=k*k;mx+=h;my+=k
    }
  }
  if(save)return
  const n=frame.length/3
  const skew=(xy-mx*my/n)/(yy-my*my/n+1)*(t-bt)*.57
  return (r-l-target.w)**2+(t-bt-target.h)**2+.07*(skew-target.skew)**2+
    124*yaw*yaw+130*pitch*pitch+230*lean*lean
}

export function register(positions,n){
  const stride=positions.length/n
  const slices=Array.from({length:n},(_,i)=>positions.subarray(i*stride,(i+1)*stride))
  const target=slices.map((_,k)=>observation(k,n))
  let angles=slices.map(()=>[0,0,0])
  for (const step of [.065,.045,.032,.024,.016,.012,.009,.006]){
    const changed=slices.map((frame,k)=>{
      const a=angles[k].slice()
      let score=rotate(frame,a,target[k])
      for(let j=0;j<3;j++){
        const orig=a[j]
        let best=orig
        for(const sign of [-1,1]){
          a[j]=orig+sign*step
          if(Math.abs(a[j])>.122)continue
          const value=rotate(frame,a,target[k])
          if(value<score){score=value;best=a[j]}
        }
        a[j]=best
      }
      return a
    })
    angles=angles.map((p,k)=>p.map((_,axis)=>{
      let sum=0,mass=0
      for(let j=-5;j<=5;j++) {
        const w=exp(-j*j/2.2)
        sum+=changed[(n+k+j)%n][axis]*w;mass+=w
      }
      return sum/mass
    }))
  }
  for(let k=0;k<n;k++)rotate(slices[k],angles[k],target[k],true)
  softenTurns(slices,.15)
  return positions
}
