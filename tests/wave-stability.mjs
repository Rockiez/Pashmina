import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import * as T from 'three/webgpu'
import { positionView, uv, vec2, vec3 } from 'three/tsl'
import { SEGMENT_MM, WAVE_LAST } from '../materials/cashmere/optics/wave-data.js'
import { waveGains } from '../materials/cashmere/optics/wave-noise.js'
import { plyResponse } from './ply-cpu.mjs'

import { width,full,tile,levels,mean,std,percentile,maxAbs,stats,tau,dot,unit,normal,frac,
  address,sample,reading,memory,contrast,installControl } from './wave-cpu.mjs'

const report={mips:[],gain:[]}

for(const [i,{x,y,w,h}] of levels.entries()){
  const fp=[0,0,0,0],hp=[0,0,0,0],error=[0,0,0,0]
  for(let j=0;j<=h;j++)for(let k=0;k<=w;k++)for(let c=0;c<4;c++){
    const addr=4*((j+y)*width+x+k)+c
    const wrap=4*((j%h+y)*width+x+k%w)+c
    assert.equal(tile[addr],tile[wrap])
    assert(Number.isFinite(tile[addr])&&tile[addr]>=0)
    if(j===h||k===w)continue
    fp[c]+=full[addr]/(w*h)
    hp[c]+=tile[addr]/(w*h)
    error[c]+=(full[addr]-tile[addr])**2/(w*h)
  }
  assert(maxAbs(fp.map(x=>x-1))<1e-6,'Linear mip lost the mean')
  assert(maxAbs(hp.map(x=>x-1))<.0006,'Half-float mean drift')
  report.mips.push({i,fp,hp,halfRMSE:error.map(Math.sqrt)})
}

const wi=unit([.3,.88,-.25]),wo=unit([.12,.76,.34])
const seeds=Array.from({length:16384},(_,id)=>address(id-31,(id*.313421-72)*SEGMENT_MM))
const strengths=[0,.04,.08,.14]
const sources=[0,.004,.035,.061,.09,.102,.16,Math.PI]
const scale=contrast(.009,.011)
const correlation=(a,b)=>{
  const m=mean(a),n=mean(b)
  return mean(a.map((x,i)=>(x-m)*(b[i]-n)))/(std(a)*std(b))
}
report.angular=[0,.004,.061,.102].map(source=>{
  const first=seeds.map(seed=>reading(normal,seed,source))
  const second=seeds.map(seed=>reading(normal,seed,source,1))
  const cross=correlation(first,second)
  const curve=[0,.703125,1.40625,2.8125,5.625,11.25,22.5].map(degrees=>{
    const a=degrees*Math.PI/180,w=[Math.sin(a),Math.cos(a),0]
    return {degrees,surface:correlation(first,seeds.map(seed=>reading(w,seed,source))),
      higher:correlation(second,seeds.map(seed=>reading(w,seed,source,1)))}
  })
  assert(Math.abs(cross)<.18&&curve[1].surface>.85&&curve[1].higher>.75)
  return {source,cross,curve}
})
for(const source of sources){
  const r=seeds.map(a=>memory(wi,wo,a,source)*scale),h=seeds.map(a=>reading(wo,a,source,1)*scale)
  for(const strength of strengths){
    const gain=v=>1+strength*v
    const reflection=stats(r.map(gain)),higher=stats(h.map(gain))
    for(const item of [reflection,higher]){
      assert(Math.abs(item.mean-1)<.005&&item.p01>0)
      if(source===Math.PI||strength===0)assert.equal(item.std,0)
    }
    report.gain.push({source,strength,reflection,higher})
  }
}
report.segmentSigma=[0,.25,.5,.75,1].map(f=>
  std(seeds.map((_,i)=>memory(wi,wo,address(i,SEGMENT_MM*(53+f)),.035))))
assert(Math.max(...report.segmentSigma)/Math.min(...report.segmentSigma)<1.04)
for(const strength of strengths){
  const row=report.gain.filter(g=>g.strength===strength)
  assert(row.every((g,i)=>!i||g.reflection.std<=row[i-1].reflection.std&&
    g.higher.std<=row[i-1].higher.std))
}
assert.equal(contrast(1,1),0)
assert.equal(contrast(.015,.02,1),0)
const seed=address(818,12.39)
const opposite=wo.map(x=>-x)
assert.equal(Math.abs(memory(opposite,wo,seed,0)),0)
assert.equal(Math.abs(reading([0,0,-1],seed,0,1)),0)
for(const c of [0,1]){
  const plus=reading([-1,1e-9,0],seed,.004,c)
  const minus=reading([-1,-1e-9,0],seed,.004,c)
  assert(Math.abs(plus-minus)<1e-6,'Azimuth seam')
}
let memoryError=0,reciprocal=0,segmentStep=0,lodStep=0
const swap=[],light=[],camera=[],positions=[]
for(let i=0;i<=900;i++){
  const t=i*tau/900
  const rotated=unit([.46*Math.sin(t),1,.26*Math.cos(t)])
  const h=unit([.33,.86,.19])
  const reflect=x=>h.map((v,j)=>2*dot(x,h)*v-x[j])
  memoryError=Math.max(memoryError,Math.abs(memory(rotated,reflect(rotated),seed,.004)-
    reading(reflect(normal),seed,.004)))
  reciprocal=Math.max(reciprocal,Math.abs(memory(rotated,wo,seed,.004)-memory(wo,rotated,seed,.004)))
  swap.push(.08*Math.abs(reading(rotated,seed,.035,1)-reading(wo,seed,.035,1)))
  const current=memory(wi,rotated,seed,.035)
  assert.equal(current,memory(wi,rotated,seed,.035))
  light.push(1+.08*memory(rotated,wo,seed,.035))
  camera.push(1+.08*current)
  positions.push(1+.08*memory(wi,wo,address(818,12.39+.21*Math.cos(t)),.035))
  for(let l=1;l<=WAVE_LAST;l++){
    const u=frac(i*.173),v=frac(i*.231)
    const prev=sample(u,v,seed.a,l-1,0,1),next=sample(u,v,seed.a,l,0,0)
    lodStep=Math.max(lodStep,Math.abs(prev-next)*.08)
  }
  const left=memory(wi,wo,address(i,SEGMENT_MM*7-1e-8),.035)
  const right=memory(wi,wo,address(i,SEGMENT_MM*7+1e-8),.035)
  segmentStep=Math.max(segmentStep,Math.abs(right-left))
}
assert(memoryError<1e-11&&reciprocal<1e-11)
assert(lodStep<.001&&segmentStep<1e-10)
const movement=a=>{
  const seam=Math.abs(a.at(-1)-a[0]),steps=a.slice(1).map((x,i)=>Math.abs(x-a[i]))
  assert(seam<1e-12&&std(a)>.001)
  return {seam,stdev:std(a),p99Step:percentile(steps,.99),maxStep:maxAbs(steps)}
}
report.motion={memoryError,surfaceSwap:reciprocal,higherSwap:stats(swap),segmentStep,lodStep,
  light:movement(light),camera:movement(camera),along:movement(positions)}

// Quadrature of the actual 4-lobe half-float ply table. Radiance uses
// pi*BSDF, so uniform projected disk samples integrate one hemisphere.
// The low-discrepancy spiral avoids locking to a tile's azimuth spacing.
const cases=[[normal,0],[normal,.72],[normal,-.94],[wi,.33],[unit([-.2,.6,.74]),-.41],
  [unit([.89,.43,-.13]),.84]]
const samples=16384
const disk=Array.from({length:samples},(_,i)=>{
  const a=(i+.5)/samples,p=i*tau*.6180339887498948
  return [Math.sqrt(a)*Math.cos(p),Math.sqrt(1-a),Math.sqrt(a)*Math.sin(p)]
})
function integrate(){
  const energy=[]
  for(const [incidence,h] of cases){
    const {evaluate,flux}=plyResponse({wi:incidence,h,lobes:4,multi:true,sigmaA:0})
    const budget=[flux.reflection*flux.surfaceFraction,flux.reflection*(1-flux.surfaceFraction),flux.transmission]
    const clean=[0,0,0]
    const direction=disk.map(w=>{
      const r=evaluate(w),t=[w[0],-w[1],w[2]]
      const surface=r.surfaceReflection,higher=r.higherReflection,trans=r.higherTransmission
      clean[0]+=surface/samples
      clean[1]+=higher/samples
      clean[2]+=trans/samples
      return {w,t,surface,higher,trans}
    })
    const baseline=dot(clean,budget)+flux.clear
    for(const source of [.004,.035,.09]){
      const changes=Array.from({length:16},(_,i)=>{
        const a=address(103+47*i,(i*.1727+1)*SEGMENT_MM)
        const delta=[0,0,0]
        for(const {w,t,surface,higher,trans} of direction){
          delta[0]+=surface*memory(incidence,w,a,source)
          delta[1]+=higher*reading(w,a,source,1)
          delta[2]+=trans*reading(t,a,source,1)
        }
        return delta.map(v=>v*scale/samples)
      })
      const deltas=changes.map(delta=>dot(delta,budget))
      const peak=changes.map(v=>v.map((x,i)=>x/clean[i]))
      const perTerm=[0,1,2].map(i=>maxAbs(peak.map(v=>v[i]*.08)))
      energy.push({incidence,h,source,clean,baseline,budget,perTerm,
        strength:strengths.map(s=>({s,maxDelta:maxAbs(deltas)*s,
          maxClosure:maxAbs(deltas.map(v=>baseline+v*s-1)),
          mean:mean(deltas)*s,ci95:2.131*std(deltas)*s/Math.sqrt(deltas.length-1)}))})
    }
  }
  const limits=strengths.map((s,i)=>({
    s,peakDelta:Math.max(...energy.map(e=>e.strength[i].maxDelta)),
    peakClosure:Math.max(...energy.map(e=>e.strength[i].maxClosure)),
    peakMean:Math.max(...energy.map(e=>Math.abs(e.strength[i].mean)))
  }))
  return {energy,limits}
}
Object.assign(report,integrate())
assert(report.limits.every(m=>m.peakClosure<=.01),'Individual wave-modulated hemisphere lost flux')
console.table(report.limits)
console.log('Temporal checks',report.motion)
console.table(report.gain.filter(g=>g.strength===.08).map(g=>({radians:g.source,
  reflectionMean:g.reflection.mean,reflectionStd:g.reflection.std,
  higherMean:g.higher.mean,higherStd:g.higher.std})))

// Standalone source generation, without renderer initialization or a device.
for(const forceWebGL of [true,false]){
  const material=new T.MeshBasicNodeMaterial()
  const gains=waveGains({wi:vec3(...wi),wo:positionView.normalize(),
    yarnId:uv().mul(300).floor(),alongMM:uv().x.mul(2137.5),pixelMM:vec2(.012),sourceRad:.035})
  material.colorNode=vec3(gains.surface,gains.higher,gains.raw)
  const mesh=new T.Mesh(new T.PlaneGeometry(),material)
  const renderer=new T.WebGPURenderer({forceWebGL,canvas:{width:1,height:1,style:{}}})
  renderer._bindings=undefined
  renderer.hasFeature=()=>false
  const builder=renderer.backend.createNodeBuilder(mesh,renderer)
  builder.scene=new T.Scene()
  builder.camera=new T.PerspectiveCamera()
  builder.build()
  const code=builder.fragmentShader
  assert.equal(code.match(/textureSampleLevel\(|textureLod\(/g)?.length,4)
  assert(!/dFdx|dFdy|dpdx|dpdy|fwidth|NaN|Infinity/.test(code))
  assert(code.includes('747796405u')&&code.includes('83492791u'))
  material.dispose()
  mesh.geometry.dispose()
}
if(process.argv.includes('--control')){
  installControl(JSON.parse(readFileSync(process.argv[process.argv.indexOf('--control')+1],'utf8')))
  report.control=integrate()
  assert(report.control.limits[2].peakClosure>report.limits[2].peakClosure)
}
if(process.argv.includes('--report'))writeFileSync(process.argv[process.argv.indexOf('--report')+1],
  JSON.stringify(report,null,2)+'\n')
