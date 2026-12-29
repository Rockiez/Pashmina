// Reciprocal projected-area balancing of the angular fits. This is a
// project extension to the beam model, not part of the ray-wave paper.
// Each h and each model have two symmetric nonnegative kernels, R and T.
// Solve d_i sum_j w_j K_ij d_j = 1. Positive quadrature -> no clipping.
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { DataUtils } from 'three/webgpu'
import { plyResponse } from '../../tests/ply-cpu.mjs'
import { plyLayout } from '../../materials/cashmere/optics/ply-data.js'

const compact=process.argv.includes('--quick')
const nt=compact?11:31,na=compact?13:29,nh=compact?5:33
const modes=[2,4,8]
const w=nt*nh,h=na*3
const packed=Buffer.alloc(w*h*8)
const {sin,cos,PI}=Math
const dirs=[],reverse=[],weights=[]
const dt=PI/2/(nt-1),da=PI/(na-1)
// Joint spherical coordinates (theta from X-Y plane, alpha from +Y).
// Only z >= 0 need be stored. Quadrature includes its reflected partner.
for(let y=0;y<na;y++)for(let x=0;x<nt;x++){
  const theta=dt*x,az=da*y-PI*.5,z=sin(theta)
  const u=sin(az)*cos(theta),v=cos(az)*cos(theta)
  dirs.push([u,v,z])
  reverse.push([u,v,-z])
  const simpson=(i,n)=>(i===0||i===n-1?1:i%2?4:2)/3
  weights.push(2*cos(az)*cos(theta)**2/PI*dt*da*simpson(x,nt)*simpson(y,na))
}
const size=dirs.length,weight=Float64Array.from(weights)
const r=new Float64Array(size*size),t=new Float64Array(size*size)
function solve(kernel){
  for(let i=0;i<size;i++)for(let j=0;j<i;j++){
    const a=i*size+j,b=j*size+i
    kernel[a]=kernel[b]=.5*(kernel[a]+kernel[b])
  }
  const d=new Float64Array(size).fill(1),f=new Float64Array(size)
  let error=Infinity
  for(let step=0;step<42&&error>3e-7;step++){
    error=0
    for(let j=0;j<size;j++)f[j]=weight[j]*d[j]
    for(let i=0;i<size;i++){
      const k=i*size
      let total=0
      for(let j=0;j<size;j++)total+=kernel[k+j]*f[j]
      const prod=total*d[i]
      error=Math.max(error,Math.abs(1-prod))
      d[i]/=Math.sqrt(prod)
    }
  }
  if(!(error<1e-4))throw Error('Unbalanced direction '+error)
  return {d,error}
}
let worst=0,lo=Infinity,hi=0
for(const multi of [false,true])for(const [j,lobes] of modes.entries()){
  const now=performance.now()
  for(let row=0;row<nh;row++){
    const impact=sin(PI/2*row/(nh-1))
    for(let i=0;i<size;i++){
      const {flux,evaluate}=plyResponse({wi:dirs[i],h:impact,multi,lobes})
      const a=flux.surfaceFraction,b=1-a
      for(let l=0;l<size;l++){
        const p=evaluate(dirs[l]),q=evaluate(reverse[l])
        const k=i*size+l
        r[k]=.5*(a*(p.surfaceReflection+q.surfaceReflection)+b*(p.higherReflection+q.higherReflection))
        t[k]=.5*(p.higherTransmission+q.higherTransmission)
      }
    }
    const sr=solve(r),st=solve(t)
    worst=Math.max(worst,sr.error,st.error)
    for(let y=0;y<na;y++)for(let x=0;x<nt;x++){
      const offset=8*(w*(na*j+y)+x+row*nt)+(multi?4:0),i=y*nt+x
      lo=Math.min(lo,sr.d[i],st.d[i])
      hi=Math.max(hi,sr.d[i],st.d[i])
      packed.writeUInt16LE(DataUtils.toHalfFloat(sr.d[i]),offset)
      packed.writeUInt16LE(DataUtils.toHalfFloat(st.d[i]),offset+2)
    }
  }
  console.log({multi,lobes,seconds:((performance.now()-now)/1000).toFixed(2),lo,hi,worst})
}
const sha256=createHash('sha256').update(packed).digest('hex')
const data={version:1,ply:plyLayout.sha256,sha256,nt,na,nh,w,h,residual:worst,half:packed.toString('base64')}
console.log({sha256,w,h,weight:weight.reduce((a,b)=>a+b),bytes:packed.length})
if(!compact)writeFileSync(new URL('../../materials/cashmere/optics/balance-table.json',import.meta.url),JSON.stringify(data)+'\n')
