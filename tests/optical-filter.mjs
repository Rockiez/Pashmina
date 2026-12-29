// Check the shipped four-dimensional piecewise linear filter against
// different quadrature nodes, and against the resolved 1+4 cross-section.
// Coordinates and measures here use a unit projected disk (not the two
// cos^2(theta), cos(alpha) hat functions used to construct the table).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { DataUtils } from 'three/webgpu'
import table from '../materials/cashmere/optics/average-table.json' with {type:'json'}
import { prepareAtlas,opticalAtlas,ATLAS_WIDTH } from '../materials/cashmere/optics/optical-atlas.js'
import { directionSample,pairFromSamples } from './ply-balanced.mjs'

const {nt,na,radius,weights,w,h}=table
const mt=(nt+1)/2,ma=(na+1)/2
const raw=Buffer.from(table.half,'base64')
assert.equal(createHash('sha256').update(raw).digest('hex'),table.sha256)
assert.deepEqual([nt,na,w,h],[47,21,987,264])
prepareAtlas({active:true,asg:true,balanced:true,filtered:true,geometry:true,wave:true,diffraction:true})
const atlas=opticalAtlas().image.data,grid=new Float32Array(raw.length/2)
for(let y=0;y<h;y++)for(let i=0;i<4*w;i++){
  const entry=atlas[((table.y+y)*ATLAS_WIDTH+table.x)*4+i]
  assert.equal(entry,raw.readUInt16LE(2*(4*w*y+i)))
  const x=DataUtils.fromHalfFloat(entry)
  assert(x>=0&&Number.isFinite(x))
  grid[4*w*y+i]=x
}
const {abs,asin,atan2,cos,sin,sqrt,PI}=Math
const mix=(a,b,t)=>a+(b-a)*t
const local=([x,y,z])=>[asin(z)*(nt-1)/PI,atan2(x,Math.max(1e-7,abs(y)))*(na-1)/PI]
const sign=x=>x<0?-1:1
function filtered(a,b,c){
  const t=abs(a[0]),r=abs(a[1])
  const u=b[0]*sign(a[0])+mt-1,v=b[1]*sign(a[1])+ma-1
  const i=Math.min(t|0,mt-2),j=Math.min(r|0,ma-2),k=Math.min(u|0,nt-2),l=Math.min(v|0,na-2)
  const s=(i+j*mt)*w+k+l*nt
  function horizontal(n){return mix(grid[4*n+c],grid[4*n+c+4],u-k)}
  function vertical(n){return mix(horizontal(n),horizontal(n+w),t-i)}
  function row(n){return mix(vertical(n),vertical(n+nt),v-l)}
  return mix(row(s),row(s+mt*w),r-j)
}
function onDisk(t,a){
  return [sqrt(t)*cos(a),sqrt(1-t),sqrt(t)*sin(a)]
}
const N=96,M=160
const directions=Array.from({length:N*M},(_,i)=>local(onDisk(((i%N)+.5)/N,2*PI*(Math.floor(i/N)+.5)/M)))
function stats(v){
  v.sort((a,b)=>a-b)
  const q=f=>v[Math.floor(f*(v.length-1))]
  return {n:v.length,mean:v.reduce((a,b)=>a+b,0)/v.length,median:q(.5),p95:q(.95),p99:q(.99),max:v.at(-1)}
}
const sample=(i,k)=>onDisk(((i+1)*(.251847+k*.1733525))%1,2*PI*((i+k)*.61803398875%1))
const result=[]
for(const multi of [false,true]){
  const opt={balanced:true,multi,lobes:4}
  const reference=[],exchange=[],energy=[],absReference=[],signal=[],errByLevel=[]
  for(let i=0;i<512;i++){
    const wi=sample(i,1),wo=sample(i,2)
    const a=local(wi),b=local(wo)
    const rays=[0,0]
    for(let j=0;j<radius.length;j++)for(const s of [1,-1]){
      const form=x=>directionSample(x,s*radius[j],multi,4)
      const pair=pairFromSamples(form(wi),form(wo),opt)
      rays[0]+=weights[j]*.5*pair.r
      rays[1]+=weights[j]*.5*pair.t
    }
    for(let k=0;k<2;k++){
      const channel=k+(multi?2:0)
      const actual=filtered(a,b,channel),rev=filtered(b,a,channel)
      exchange.push(abs(actual-rev)/Math.max(1e-9,actual,rev))
      errByLevel.push([Math.max(actual,rev),abs(actual-rev)])
      absReference.push(abs(actual-rays[k]))
      reference.push(abs(actual-rays[k])/Math.max(rays[k],1e-5))
      signal.push(rays[k])
      if(i<48){
        let integral=0
        for(const d of directions)integral+=filtered(a,d,channel)
        energy.push(abs(integral/directions.length-1))
      }
    }
  }
  const metrics={multi,exchange:stats(exchange),dark:stats(errByLevel.sort((a,b)=>a[0]-b[0]).slice(0,102).map(r=>r[1])),
    flux:stats(energy),relative:stats(reference),absolute:stats(absReference),
    weightedL1:stats(absReference).mean/stats(signal).mean}
  result.push(metrics)
  console.log(multi?'multi-ply':'single-ply',JSON.stringify(metrics))
  assert(metrics.exchange.max<1e-10)
  assert(metrics.flux.max<.01)
  assert(metrics.weightedL1<.01)
}
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify({sha256:table.sha256,N,M,result},null,2)+'\n')
