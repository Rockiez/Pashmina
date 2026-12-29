// Direct beam model vs reciprocal, independently balanced, angular shapes.
// No wave gains, no interreflection, raw projected radiance before tone map.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { directionSample,pairFromSamples } from './ply-balanced.mjs'
import balance from '../materials/cashmere/optics/balance-table.json' with {type:'json'}

const {sin,cos,abs,PI}=Math
function direction(theta,alpha){
  return [sin(alpha)*cos(theta),cos(alpha)*cos(theta),sin(theta)]
}

// Midpoint quadrature on an independent grid, exact projected area per cell.
function hemisphere(n){
  const directions=[],weights=[]
  for(let i=0;i<n;i++){
    const t0=PI*(i/n-.5),t1=t0+PI/n
    const w=.5*(t1-t0)+.25*(sin(2*t1)-sin(2*t0))
    for(let j=0;j<2*n;j++){
      const a0=PI*(j/(2*n)-.5),a1=a0+PI/(2*n)
      directions.push(direction((t1+t0)/2,(a1+a0)/2))
      weights.push(w*(sin(a1)-sin(a0))/PI)
    }
  }
  assert(abs(weights.reduce((a,b)=>a+b,0)-1)<1e-10)
  return {directions,weights}
}

function stats(values){
  if(!values.length)return {count:0}
  values.sort((a,b)=>a-b)
  const q=f=>values[Math.floor((values.length-1)*f)]
  return {count:values.length,mean:values.reduce((a,b)=>a+b,0)/values.length,
    min:q(0),median:q(.5),p95:q(.95),p99:q(.99),max:q(1)}
}
function darkComparison(multi,lobes){
  // Ink-dark fibres. Define the dark tail from the brighter of each
  // swapped pair so large one-sided highlights cannot look like good fits.
  const rows=[]
  for(let i=0;i<4096;i++){
    const h=2*((i*.4142135623730951)%1)-1
    const from=t=>direction(PI*((i*t)%1-.5),PI*((i*(t+.23453))%1-.5))
    const a=directionSample(from(.785398),h,multi,lobes,24)
    const b=directionSample(from(.331619),h,multi,lobes,24)
    const s=pairFromSamples(a,b,raw),t=pairFromSamples(b,a,raw)
    function compare(x,y){rows.push({level:Math.max(x,y),error:abs(x-y)})}
    compare(s.r*a.flux.reflection,t.r*b.flux.reflection)
    compare(s.t*a.flux.transmission,t.t*b.flux.transmission)
  }
  const low=rows.sort((a,b)=>a.level-b.level).slice(0,Math.floor(rows.length/10))
  return {sigma:24,threshold:low.at(-1).level,absolute:stats(low.map(t=>t.error))}
}
const relative=(x,y)=>2*abs(x-y)/Math.max(1e-10,x+y)
const n=Number(process.argv.find(v=>v.startsWith('--order='))?.split('=')[1]??48)
const {directions,weights}=hemisphere(n)
const views=[]
for(const theta of [0,.23,-.58,.91,-1.19,1.35])for(const alpha of [-1.28,-.49,0,.41,1.22])
  views.push(direction(theta,alpha))
const impact=[0,.31,.6,.85,.96]
const white={balance:balance.sha256,ply:balance.ply,grid:[n,2*n],views:views.length,
  impact,relativeStride:13,rows:[]}
const balanced={balanced:true,direct:false},raw={balanced:false,direct:true}
for(const multi of [false,true])for(const lobes of [2,4,8]){
  const directR=[],directT=[],balancedRel=[],directWhite=[],whiteError=[],rError=[],tError=[]
  let worst=null
  for(const h of impact){
    const sample=wi=>directionSample(wi,h,multi,lobes,0)
    const incident=directions.map(sample)
    for(const [v,wo] of views.entries()){
      const b=sample(wo)
      let reflected=0,transmitted=0,total=b.flux.clear
      for(let i=0;i<directions.length;i++){
        const a=incident[i]
        const current=pairFromSamples(a,b,balanced)
        const forward=pairFromSamples(a,b,raw)
        const x=forward.r*a.flux.reflection,y=forward.t*a.flux.transmission
        total+=(x+y)*weights[i]
        reflected+=current.r*weights[i]
        transmitted+=current.t*weights[i]
        // Subsample pairs for the error distribution only. All directions
        // enter the full white environment integral.
        if((i+v)%white.relativeStride===0){
          const rev=pairFromSamples(b,a,balanced),back=pairFromSamples(b,a,raw)
          const xr=back.r*b.flux.reflection,yr=back.t*b.flux.transmission
          directR.push(relative(x,xr))
          directT.push(relative(y,yr))
          balancedRel.push(relative(current.r,rev.r),relative(current.t,rev.t))
        }
      }
      directWhite.push(total)
      rError.push(abs(reflected-1))
      tError.push(abs(transmitted-1))
      whiteError.push(abs(.5*(reflected+transmitted)-1))
      const error=Math.max(abs(reflected-1),abs(transmitted-1))
      if(!worst||error>worst.error)worst={h,wo,reflected,transmitted,error}
    }
  }
  const row={multi,lobes,directR:stats(directR),directT:stats(directT),darkDecile:darkComparison(multi,lobes),
    balancedRelative:stats(balancedRel),directFurnace:stats(directWhite),
    balancedFurnaceError:stats(whiteError),reflectionError:stats(rError),
    transmissionError:stats(tError),worst,conditionalPass:worst.error<=.01}
  white.rows.push(row)
  assert(Number.isFinite(row.directFurnace.max))
  assert(row.balancedRelative.max<1e-12)
  if(n>=48){
    assert(row.balancedFurnaceError.max<=.01,'Balanced unit white environment')
    assert(row.conditionalPass,'Conditional projected integral')
  }
  console.log('multi',multi,'1+'+lobes,'direct R/T p50 rel',row.directR.median.toFixed(4),row.directT.median.toFixed(4),
    'white min/max',row.directFurnace.min.toFixed(4),row.directFurnace.max.toFixed(4),
    'balanced max errors',row.reflectionError.max.toFixed(5),row.transmissionError.max.toFixed(5),
    'balanced white max',row.balancedFurnaceError.max.toFixed(5),
    row.conditionalPass?'':'conditional energy above 1%')
}
if(process.argv.includes('--publish')){
  writeFileSync(new URL('../docs/ply-reciprocity.json',import.meta.url),JSON.stringify(white,null,2)+'\n')
}
