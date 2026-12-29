// Independent quadrature of the ordered and bidirectional pair fits under
// the two angular variations. Reuse absorption recorded by the held-out
// geometric tracer; never estimate absorption from the fitted R and T.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { DataUtils } from 'three/webgpu'
import table from '../materials/cashmere/optics/balance-table.json' with { type:'json' }
import { plyLayout } from '../materials/cashmere/optics/ply-data.js'
import fixture from './ply-fixture.json' with { type:'json' }
import { plyResponse } from './ply-cpu.mjs'
import { address, contrast, reading, memory, mean, percentile, maxAbs, tau } from './wave-cpu.mjs'

assert.equal(table.ply,plyLayout.sha256)
const {nt,na,nh,w}=table
const buffer=Buffer.from(table.half,'base64')
const values=Float32Array.from({length:buffer.length/2},(_,i)=>
  DataUtils.fromHalfFloat(buffer.readUInt16LE(2*i)))
function factor([x,y,z],h,multi,lobes){
  const tilt=Math.asin(Math.min(Math.abs(z),1))*2/Math.PI*(nt-1)
  const azimuth=(Math.atan2(h<0?-x:x,Math.max(1e-7,Math.abs(y)))/Math.PI+.5)*(na-1)
  const impact=Math.asin(Math.abs(h))*2/Math.PI*(nh-1)
  const a=Math.floor(tilt),b=Math.floor(azimuth),d=Math.floor(impact)
  const row=na*[2,4,8].indexOf(lobes)
  let r=0,t=0
  for(let i=0;i<=1;i++)for(let j=0;j<=1;j++)for(let k=0;k<=1;k++){
    const u=Math.min(a+i,nt-1)+nt*Math.min(d+k,nh-1)
    const v=row+Math.min(b+j,na-1)
    const weight=(1-Math.abs(tilt-a-i))*(1-Math.abs(azimuth-b-j))*(1-Math.abs(impact-d-k))
    const index=(v*w+u)*4+(multi?2:0)
    r+=values[index]*weight
    t+=values[index+1]*weight
  }
  return [r,t]
}

const N=16384,lobes=4,strengths=[0,.04,.08,.14],sources=[.004,.035,.061,.102]
// In yarnDirections a fully resolved family keeps 54% of the fitted
// directional response and a broad, symmetric axial term for the rest.
// Keep the raw pair test independent of this attenuation.
const resolvedFraction=.54
const disk=Array.from({length:N},(_,i)=>{
  const r=(i+.5)/N,p=i*tau*.6180339887498948
  return [Math.sqrt(r)*Math.cos(p),Math.sqrt(1-r),Math.sqrt(r)*Math.sin(p)]
})
const results=[],checks=[],exchange=[],faces=[]
let maxFaceTransform=0,maxFacePair=0
const flip=([x,y,z])=>[-x,-y,z]
const scale=contrast(.009,.011)
for(const [caseId,{theta,h,multi,reference}] of fixture.held.entries()){
  const wi=[0,Math.cos(theta),Math.sin(theta)]
  const params={h,multi,lobes}
  const {flux,evaluate}=plyResponse({wi,...params,sigmaA:fixture.sigma})
  const [fr,ft]=factor(wi,h,multi,lobes)
  const mirrored=plyResponse({...params,h:-h,wi:flip(wi)})
  const dirs=disk.map((wo,index)=>{
    const a=evaluate(wo)
    const inverse=plyResponse({...params,wi:wo})
    const b=inverse.evaluate(wi)
    const [gr,gt]=factor(wo,h,multi,lobes)
    const f0=flux.surfaceFraction[0],f1=inverse.flux.surfaceFraction
    const sr=.5*fr*gr*(a.surfaceReflection*f0+b.surfaceReflection*f1)
    const hr=.5*fr*gr*(a.higherReflection*(1-f0)+b.higherReflection*(1-f1))
    const ht=.5*ft*gt*(a.higherTransmission+b.higherTransmission)
    if(index%128===0){
      const other=mirrored.evaluate(flip(wo))
      const [rf,tf]=factor(flip(wo),-h,multi,lobes)
      maxFacePair=Math.max(maxFacePair,Math.abs(gr-rf),Math.abs(gt-tf),
        Math.abs(a.surfaceReflection-other.surfaceReflection),
        Math.abs(a.higherReflection-other.higherReflection),
        Math.abs(a.higherTransmission-other.higherTransmission))
    }
    // The reverse skin's camera-facing frame has -X, -Y and the same Z.
    // The same signed physical h changes sign in that reversed frame.
    return {wo,reverse:[-wo[0],wo[1],wo[2]],a,sr,hr,ht}
  })
  const integrate=fn=>dirs.reduce((s,v)=>s+fn(v),0)/N
  const sr=integrate(q=>q.a.surfaceReflection),hr=integrate(q=>q.a.higherReflection)
  const ht=integrate(q=>q.a.higherTransmission)
  const R0=integrate(q=>q.sr+q.hr),T0=integrate(q=>q.ht)
  const axialMean=integrate(q=>q.wo[2]*wi[2])
  const broadR=1-.32*axialMean,broadT=1-.58*axialMean
  for(const source of sources)for(let instance=0;instance<4;instance++){
    // The two production widths share the shader's angular box filter,
    // evaluated at a representative roughness of .70. The narrow probes
    // isolate the source alone, with no angular pixel broadening.
    const applied=source<.06?source:Math.hypot(source,.70*.021/Math.sqrt(12))
    const seed=address(17+caseId*241+instance*733,instance*.5431+caseId*.723)
    const incident=reading(wi,seed,applied,1)*scale
    let ds=0,dr=0,dt=0,bR=0,bT=0
    for(let i=0;i<N;i++){
      const q=dirs[i]
      const surface=memory(wi,q.wo,seed,applied)*scale
      const higher=reading(q.wo,seed,applied,1)*scale
      const transmitted=reading(q.reverse,seed,applied,1)*scale
      ds+=q.a.surfaceReflection*surface
      dr+=q.a.higherReflection*higher
      dt+=q.a.higherTransmission*transmitted
      bR+=q.sr*surface+q.hr*higher
      bT+=q.ht*transmitted
      if(i%128===0){
        const invert=memory(q.wo,wi,seed,applied)*scale
        const other=memory(flip(wi),flip(q.wo),seed,applied)*scale
        // S=diag(-1,-1,1), N=+Y. The canonical query obeys
        // 2 (SH).y SH - N = -S (2 H.y H - N).
        const reflected=memory([wi[0],wi[1],-wi[2]],
          [q.wo[0],q.wo[1],-q.wo[2]],seed,applied)*scale
        maxFaceTransform=Math.max(maxFaceTransform,Math.abs(other-reflected))
        faces.push({source,surface:.08*Math.abs(surface-other),
          higher:.08*Math.abs(higher-reading(flip(q.wo),seed,applied,1)*scale)})
        for(const s of strengths){
          const a=q.sr*(1+s*surface)+q.hr*(1+s*higher)
          const b=q.sr*(1+s*invert)+q.hr*(1+s*incident)
          const c=q.ht*(1+s*transmitted),d=q.ht*(1+s*incident)
          for(const [branch,x,y] of [['R',a,b],['T',c,d]]){
            const diff=Math.abs(x-y),level=(x+y)*.5
            const wide=1-(branch==='R'?.32:.58)*wi[2]*q.wo[2]
            const mixedLevel=resolvedFraction*level+(1-resolvedFraction)*wide
            const mixedDifference=resolvedFraction*diff
            exchange.push({s,source,branch,relative:diff/Math.max(1e-6,level),absolute:diff,dark:level<.05,
              familyRelative:mixedDifference/Math.max(1e-6,mixedLevel),familyAbsolute:mixedDifference})
          }
        }
      }
    }
    for(const s of strengths){
      const R=R0+s*bR/N,T=T0+s*bT/N
      checks.push({caseId,source,instance,s,R,T,R0,T0})
      for(let j=0;j<reference.length;j++){
        const A=reference[j][5],r=flux.reflection[j],t=flux.transmission[j],f=flux.surfaceFraction[j]
        const direct=r*(f*(sr+s*ds/N)+(1-f)*(hr+s*dr/N))+t*(ht+s*dt/N)+flux.clear+A
        // Reuse the same directional budgets in the reciprocal ablation.
        // The full material also has separate absorption/fuzz tests.
        const balanced=r*R+t*T+flux.clear+A
        const family=resolvedFraction*(r*R+t*T)+(1-resolvedFraction)*(r*broadR+t*broadT)+flux.clear+A
        results.push({caseId,source,instance,s,absorption:fixture.sigma[j],direct,balanced,family})
      }
    }
  }
}

const summary=a=>({mean:mean(a),p95Absolute:percentile(a.map(Math.abs),.95),maxAbsolute:maxAbs(a)})
const energy=strengths.map(s=>{
  const selected=results.filter(x=>x.s===s),rows=checks.filter(x=>x.s===s)
  const worst=key=>selected.reduce((a,b)=>Math.abs(a[key]-1)>Math.abs(b[key]-1)?a:b)
  return {s,integrals:selected.length,direct:summary(selected.map(x=>x.direct-1)),
    balanced:summary(selected.map(x=>x.balanced-1)),family:summary(selected.map(x=>x.family-1)),
    worstDirect:worst('direct'),worstBalanced:worst('balanced'),worstFamily:worst('family'),
    R:summary(rows.map(x=>x.R-1)),T:summary(rows.map(x=>x.T-1)),
    waveDeltaR:summary(rows.map(x=>x.R-x.R0)),waveDeltaT:summary(rows.map(x=>x.T-x.T0))}
})
const reciprocity=sources.flatMap(source=>strengths.flatMap(s=>['R','T'].map(branch=>{
  const selected=exchange.filter(x=>x.s===s&&x.branch===branch&&x.source===source)
  const values=selected.map(x=>x.relative)
  return {source,s,branch,n:values.length,relativeP50:percentile(values,.5),relativeP95:percentile(values,.95),
    relativeP99:percentile(values,.99),darkAbsolute:summary(selected.filter(x=>x.dark).map(x=>x.absolute))}
})))
const bySource=sources.flatMap(source=>strengths.map(s=>{
  const section=results.filter(x=>x.source===source&&x.s===s)
  return {source,s,balanced:summary(section.map(x=>x.balanced-1)),direct:summary(section.map(x=>x.direct-1))}
}))
const familyReciprocity=sources.flatMap(source=>strengths.flatMap(s=>['R','T'].map(branch=>{
  const selected=exchange.filter(x=>x.s===s&&x.branch===branch&&x.source===source)
  const values=selected.map(x=>x.familyRelative)
  return {source,s,branch,n:values.length,relativeP50:percentile(values,.5),relativeP95:percentile(values,.95),
    relativeP99:percentile(values,.99),absolute:summary(selected.map(x=>x.familyAbsolute))}
})))
const flipStudy={maxFaceTransform,maxFacePair,atStrength08:sources.map(source=>{
  const selected=faces.filter(x=>x.source===source)
  return {source,surface:summary(selected.map(x=>x.surface)),higher:summary(selected.map(x=>x.higher))}
})}
console.table(energy.map(e=>({strength:e.s,directMax:e.direct.maxAbsolute,
  balancedMean:e.balanced.mean,balancedMax:e.balanced.maxAbsolute,
  waveR:e.waveDeltaR.maxAbsolute,waveT:e.waveDeltaT.maxAbsolute})))
console.table(reciprocity.filter(e=>e.s===.08).map(({darkAbsolute,...e})=>({...e,darkMax:darkAbsolute.maxAbsolute})))
assert.equal(fixture.held.length,32)
assert(reciprocity.every(e=>e.s>0||e.relativeP99===0))
assert(familyReciprocity.every((e,i)=>e.relativeP95<=reciprocity[i].relativeP95))
assert(energy.every(e=>e.family.maxAbsolute<=.01))
assert(maxFacePair<1e-7&&maxFaceTransform<1e-10)
assert(energy.every(e=>e.direct.maxAbsolute<=.01&&e.balanced.maxAbsolute<=.01),
  'Held-out absorption and wave-modulated angular integrals do not close')
assert(energy.every(e=>e.waveDeltaR.maxAbsolute<.01&&e.waveDeltaT.maxAbsolute<.01))
const report={N,lobes,sources,ply:table.ply,balance:table.sha256,energy,reciprocity,bySource,flipStudy,
  resolvedFraction,familyReciprocity}
if(process.argv.includes('--report'))writeFileSync(process.argv[process.argv.indexOf('--report')+1],
  JSON.stringify(report,null,2)+'\n')
