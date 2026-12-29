import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { address, reading, memory, contrast, mean, std, percentile, maxAbs, unit } from './wave-cpu.mjs'
import { uniformSamples } from './optical-photons.mjs'

const seed=133794
const rnd=uniformSamples(seed)
const flip=([x,y,z])=>[-x,-y,z]
const common=(w,face)=>face<0?flip(w):w
function gains(i,o,face,id,d,source,pixel=[.009,.016],defocus=0){
  const draw=address(id,d)
  const footprint=contrast(...pixel,defocus)
  const a=reading(common(i,face),draw,source,1)
  const b=reading(common(o,face),draw,source,1)
  const ab=1.84*a*b
  return {
    S:memory(i,o,draw,source)*footprint,
    H:ab/Math.sqrt(1+(ab/4.5)**2)*footprint,
    single:b*footprint
  }
}
const ranges=[],curves=[]
let swap=0,turn=0,pivot=0
for(const radius of [.004,.036,.061,.102,Math.PI]){
  const rows=[]
  for(let j=0;j<16384;j++){
    const ray=sign=>{
      const u=rnd(),t=2*Math.PI*rnd(),r=Math.sqrt(1-u)
      return [Math.sin(t)*r,sign*Math.sqrt(u),Math.cos(t)*r]
    }
    const i=ray((j&2)?1:-1),o=ray(1),id=(j*811)%5671,d=rnd()*1024,sign=(j&1)?-1:1
    const a=gains(i,o,sign,id,d,radius)
    const b=gains(o,i,sign,id,d,radius)
    const c=gains(flip(o),flip(i),-sign,id,d,radius)
    swap=Math.max(swap,Math.abs(a.H-b.H),Math.abs(a.S-b.S))
    turn=Math.max(turn,Math.abs(a.H-c.H))
    if(j%16===0){
      const seam=.12*(1+j%7951)
      const l=gains(i,o,sign,id,seam-1e-8,radius),r=gains(i,o,sign,id,seam+1e-8,radius)
      pivot=Math.max(pivot,Math.abs(l.H-r.H))
    }
    rows.push(a)
  }
  for(const strength of [0,.04,.08,.14]){
    const record={radius,strength}
    for(const k of ['S','H','single']){
      const z=rows.map(x=>x[k]*strength)
      record[k]={bias:mean(z),std:std(z),p01:percentile(z,.01),p99:percentile(z,.99),max:maxAbs(z)}
      assert(z.every(x=>x>-1))
    }
    ranges.push(record)
  }
  const wi=unit([.26,.83,-.52]),source=radius
  const ticks=[]
  for(let j=0;j<=720;j++){
    const angle=(2*Math.PI*j)/720
    const wo=unit([.76*Math.cos(angle),.69,.76*Math.sin(angle)])
    const q=gains(wi,wo,1,3754,761.656,source)
    ticks.push([angle,q.S*.08,q.H*.08,q.single*.08])
  }
  assert(Math.abs(ticks[0][2]-ticks.at(-1)[2])<1e-12)
  curves.push({radius,ticks})
}
assert(swap<1e-11&&turn<1e-11&&pivot<1e-9)
for(const q of ranges){
  assert(Math.abs(q.H.bias)<.004)
  if(q.radius===Math.PI||q.strength===0)assert.equal(q.H.max,0)
}
const result={seed,swap,turn,pivot,ranges,curves}
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(result))
console.log(JSON.stringify({swap,turn,pivot,production:ranges.filter(x=>x.strength===.08&&[.061,.102].includes(x.radius))}))
