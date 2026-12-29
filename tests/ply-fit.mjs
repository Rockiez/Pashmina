import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { DataUtils } from 'three/webgpu'
import { plyAtlas,plyLayout } from '../materials/cashmere/optics/ply-data.js'
import { plyResponse,plySampler } from './ply-cpu.mjs'
import { raySlice } from './ply-rays.mjs'
import fixture from './ply-fixture.json' with { type:'json' }

const {width,height,data}=plyAtlas()
assert(width<=1024&&height<=128&&data.length===width*height*4)
assert(data.every(x=>Number.isFinite(DataUtils.fromHalfFloat(x))))
assert.equal(createHash('sha256').update(data).digest('hex'),plyLayout.sha256)
assert.deepEqual(fixture.sigma,plyLayout.sigma)
assert.equal(fixture.seed,20261227)
assert.equal(fixture.held.length,32)

const {PI,cos,sin,abs}=Math
const direction=(theta,alpha=0)=>[sin(alpha)*cos(theta),cos(alpha)*cos(theta),sin(theta)]
function hemisphere(n){
  const dirs=[]
  for(let i=0;i<n;i++){
    const t0=(i/n-.5)*PI,t1=t0+PI/n,t=(t0+t1)/2
    const dt=(t1-t0)/2+(sin(2*t1)-sin(2*t0))/4
    for(let j=0;j<n;j++){
      const phi0=j*PI/n,phi1=phi0+PI/n,phi=(phi0+phi1)/2
      const area=dt*(cos(phi0)-cos(phi1))/PI
      dirs.push({wo:[cos(t)*cos(phi),cos(t)*sin(phi),sin(t)],area})
    }
  }
  assert(abs(dirs.reduce((s,p)=>s+p.area,0)-1)<1e-10)
  return dirs
}
const hemi=hemisphere(96)
function integrate(evaluate){
  let s=0,r=0,t=0
  for(const {wo,area} of hemi){
    const a=evaluate(wo)
    assert(a.surfaceReflection>=0&&a.higherReflection>=0&&a.higherTransmission>=0)
    s+=a.surfaceReflection*area
    r+=a.higherReflection*area
    t+=a.higherTransmission*area
  }
  return {s,r,t}
}
let maxBalance=0,maxIntegral=0,maxFlux=0,checked=0
for(const row of fixture.held){
  const {theta,h,multi,reference}=row
  for(const lobes of [2,4,8]){
    const {flux,evaluate}=plyResponse({wi:direction(theta),h,multi,lobes,sigmaA:fixture.sigma})
    const {s,r,t}=integrate(evaluate)
    maxIntegral=Math.max(maxIntegral,abs(s-1),abs(r-1),abs(t-1))
    reference.forEach(([sr,hr,st,ht,c,a,direct,second,remaining,caught],i)=>{
      const R=flux.reflection[i],T=flux.transmission[i],f=flux.surfaceFraction[i]
      assert(f>=0&&f<=1&&R>=0&&T>=0&&flux.clear>=0&&flux.clear<=1)
      if(i)assert(R<=flux.reflection[i-1]+1e-8&&T<=flux.transmission[i-1]+1e-8)
      // The path absorption in fixture comes from a separately seeded trace.
      // Do not infer it by subtracting these same fitted fluxes from 1.
      maxBalance=Math.max(maxBalance,abs(R*(s*f+r*(1-f))+T*t+flux.clear+a-1))
      maxFlux=Math.max(maxFlux,abs(sr+hr-R),abs(st+ht-T),abs(c-flux.clear))
      assert(abs(sr+hr+st+ht-direct-second-remaining)<1e-7)
      if(!multi)assert.equal(caught+second+remaining,0)
      checked++
    })
  }
}
assert(maxBalance<=.01,'Projected energy error '+maxBalance)
assert(maxFlux<=.01,'Raw hemisphere flux error '+maxFlux)
assert(maxIntegral<.018,'An individual conditional distribution lost support')

// Test *both* sides of each actual block boundary, and both symmetry planes.
// The h grid is uniform in asin(h), the angular grid in theta.
let blockJump=0,mirrorError=0
const options=[2,4,8].flatMap(lobes=>[true,false].map(multi=>({lobes,multi})))
const error=(a,b)=>Math.max(...Object.keys(a).map(k=>abs(a[k]-b[k])))
for(const o of options){
  for(let i=0;i<17;i++)for(let j=0;j<9;j++){
    const angle=plyLayout.maxTheta*i/16,u=PI*j/16
    const v=(i*19+j*41)*.829
    const wo=direction(.91*sin(v),1.16*cos(v))
    const sample=(t,h)=>plySampler({...o,h,wi:direction(t,.7),wo,sigmaA:3.7})
    const left=sample(angle-1e-7,sin(u-1e-7)),right=sample(angle+1e-7,sin(u+1e-7))
    const a=sample(angle,sin(u))
    const mirror=plySampler({...o,h:-sin(u),wi:direction(-angle,-.7),
      wo:[-wo[0],-wo[1],-wo[2]],sigmaA:3.7})
    blockJump=Math.max(blockJump,error(left,right))
    mirrorError=Math.max(mirrorError,error(a,mirror))
  }
  for(const wi of [[1,0,0],[0,0,1],[0,0,-1],[0,-1,0]]){
    const out=plySampler({...o,h:-1,wi,wo:wi,sigmaA:99})
    assert(Object.values(out).every(x=>Number.isFinite(x)&&x>=0))
  }
}
assert(blockJump<.0001,'Non-continuous block interpolation '+blockJump)
assert(mirrorError<.0001,'Yarn mirror mismatch '+mirrorError)

// Rotate the strand +90 degrees around the fabric normal. Under a fixed
// light the elongated response must move. Rotate the light and viewer too
// and the response must be unchanged in local coordinates.
const alongZ=([x,y,z])=>[x,y,z],alongX=([x,y,z])=>[-z,y,x]
const quarterTurn=([x,y,z])=>[z,y,-x]
const light=direction(.75,.28),viewer=direction(-.75,-.28)
const evaluateFrame=(basis,wi,wo)=>plySampler({wi:basis(wi),wo:basis(wo),h:.4,lobes:4,multi:true})
const fixed=evaluateFrame(alongZ,light,viewer)
assert(error(fixed,evaluateFrame(alongX,quarterTurn(light),quarterTurn(viewer)))<1e-10)
assert(error(fixed,evaluateFrame(alongX,light,viewer))>.05)

// The small comparison uses original float32 angular bins. Reintegrate
// its independent interpolation basis, not the sampled ASG directions.
let maxRayIntegral=0
for(const index of [24,4,8,0])for(const multi of [false,true])for(const sigmaA of [0,5,15]){
  const ray=raySlice({index,multi,sigmaA}),m=integrate(ray.evaluate)
  const {reflection,transmission,clear,absorbed}=ray.flux
  assert(abs(reflection+transmission+clear+absorbed-1)<1e-5)
  maxRayIntegral=Math.max(maxRayIntegral,...Object.values(m).map(v=>abs(v-1)))
}
assert(maxRayIntegral<.008,'Raw reference interpolation '+maxRayIntegral)
assert.throws(()=>raySlice({sigmaA:2}),RangeError)
assert.throws(()=>plySampler({lobes:3}),RangeError)
console.log('Ply holdouts',JSON.stringify({checked,maxBalance,maxFlux,maxIntegral,
  blockJump,mirrorError,maxRayIntegral,bytes:data.byteLength,sha256:plyLayout.sha256}))
