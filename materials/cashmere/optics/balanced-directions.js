import { atan, float, mix, smoothstep } from 'three/tsl'
import { opticsBilinear } from './optical-atlas.js'
import { evaluatePlyScattering } from './ply-scattering.js'
import { plyStorageBilinear } from './ply-storage.js'
import { waveGains } from './wave-noise.js'
import averageTable from './average-table.json' with {type:'json'}
import table from './balance-table.json' with {type:'json'}

const {nt,na,nh}=table
function balanceFactors(w,h,multi,lobes){
  const row=[2,4,8].indexOf(lobes)
  const tx=w.z.abs().saturate().asin().mul((nt-1)*2/Math.PI)
  const cross=h.lessThan(0).select(w.x.negate(),w.x)
  const ty=atan(cross,w.y.abs().max(1e-7)).mul(1/Math.PI).add(.5).saturate()
    .mul(na-1).add(310+na*row)
  const depth=h.abs().saturate().asin().mul((nh-1)*2/Math.PI)
  const i=depth.floor().min(nh-2),u=tx.add(i.mul(nt))
  const p=mix(opticsBilinear(u,ty),opticsBilinear(u.add(nt),ty),depth.sub(i))
  return multi?p.zw:p.xy
}
// The forward ray fit is not reciprocal at fixed h. Symmetrize the two
// beam evaluations, then use the diagonal normalization in both directions.
// The two gains multiply the constituent scattering paths, never the summed
// image. Without wave noise, this operation is invariant to wi <-> wo.
export function pairDirection({wi,wo,h,optics,sigmaA,gain}){
  const {multi,lobes,balanced,direct}=optics
  const lookup=optics.table==='storage'?plyStorageBilinear:opticsBilinear
  const evaluate=(l,v)=>evaluatePlyScattering({wi:l,wo:v,h,multi,lobes,
    sigmaA:direct?sigmaA:null,lookup})
  const a=evaluate(wi,wo)
  const parts=p=>{
    const surface=p.surfaceReflection.mul(gain.surface)
    const higher=p.higherReflection.mul(gain.higher)
    return {r:mix(higher,surface,p.surfaceFraction),t:p.higherTransmission.mul(gain.higher)}
  }
  const front=parts(a)
  if(!balanced||direct)return {...front,flux:a}
  const back=parts(evaluate(wo,wi))
  const weight=balanceFactors(wi,h,multi,lobes).mul(balanceFactors(wo,h,multi,lobes)).mul(.5)
  return {r:front.r.add(back.r).mul(weight.x),t:front.t.add(back.t).mul(weight.y),flux:a}
}
// Integrate one whole cross-section when a pixel covers several yarns.
// Layers and directions remain distinct at infinity. Reduce the first
// direction to an octant by simultaneous sign flips on both directions.
// Two bilinear dimensions per tap, four taps for the other two.
export function spatialAverage(wi,wo,multi){
  const {nt,na,x:ox,y:oy}=averageTable
  const mt=(nt+1)/2,ma=(na+1)/2
  const signed=(x,s)=>s.lessThan(0).select(x.negate(),x)
  const ti=wi.z.abs().saturate().asin().mul((nt-1)/Math.PI)
  const to=signed(wo.z,wi.z).clamp(-1,1).asin().mul((nt-1)/Math.PI).add(mt-1)
  const ai=atan(wi.x.abs(),wi.y.abs().max(1e-7)).mul((na-1)/Math.PI)
  const ao=atan(signed(wo.x,wi.x),wo.y.abs().max(1e-7)).mul((na-1)/Math.PI).add(ma-1)
  const a=ai.clamp(0,ma-1),b=ao.clamp(0,na-1)
  const j=a.floor().min(ma-2),k=b.floor().min(na-2)
  const x=to.clamp(0,nt-1).add(k.mul(nt)).add(ox)
  const y=ti.min(mt-1).add(j.mul(mt)).add(oy)
  const line=v=>mix(opticsBilinear(x,v),opticsBilinear(x.add(nt),v),b.sub(k))
  const value=mix(line(y),line(y.add(mt)),a.sub(j))
  return multi?value.zw:value.xy
}
const neutral={surface:float(1),higher:float(1)}
// Direct-ply experiment. Use view-to-light tracing for the unresolved
// hemispherical fill and the clear ray. Neither a second KM term nor
// light-to-view flux belongs on the same path.
export function viewFlux({frame,medium,optics,gap}){
  const {multi,lobes}=optics
  const lookup=optics.table==='storage'?plyStorageBilinear:opticsBilinear
  const along=q=>evaluatePlyScattering({wi:q.wo,wo:q.wo,h:q.h,
    multi,lobes,sigmaA:medium.plyA,lookup})
  const u=along(frame.warp),v=along(frame.weft)
  const weighted=k=>mix(v[k],u[k],frame.warpWeight).mul(gap.oneMinus())
  const R=weighted('reflection'),T=weighted('transmission'),C=weighted('clear').add(gap)
  return {R,T,C,total:T.add(C),gap}
}
// Each light supplies a normalized irradiance. Only the resolved fraction
// uses a particular cross section. At distant scales approach a broad,
// reciprocal longitudinal distribution rather than varying an unresolved ID.
export function yarnDirections({frame,optics,light,rough,sourceRad,defocus,medium,old}){
  const family=q=>{
    const wi=q.local(light),wo=q.wo
    // Only part of the family stays in the same optically resolved
    // bundle. The rest averages across neighbouring twists and directions.
    const reveal=smoothstep(.58,4.4,q.projectedWidth)
    const resolve=reveal.mul(optics.direct?1:.54)
    const gain=optics.wave?waveGains({wi,wo,paired:optics.pairedNoise,face:frame.side,yarnId:q.yarnId,alongMM:q.alongMM,pixelMM:q.pixelMM,
      sourceRad,defocus,strength:optics.strength,angularRad:rough.mul(.021)}):neutral
    let r,t,caught=float(0)
    if(optics.asg){
      const fit=pairDirection({wi,wo,h:q.h,optics,gain,sigmaA:medium.plyA})
      const axial=wi.z.mul(wo.z)
      const broadR=axial.mul(-.32).add(1),broadT=axial.mul(-.58).add(1)
      if(optics.filtered&&!optics.direct){
        const average=spatialAverage(wi,wo,optics.multi)
        r=mix(broadR,mix(average.x,fit.r,reveal),.54)
        t=mix(broadT,mix(average.y,fit.t,reveal),.54)
      }else{
        r=mix(broadR,fit.r,resolve)
        t=mix(broadT,fit.t,resolve)
      }
      if(optics.direct){
        r=r.mul(fit.flux.reflection)
        t=t.mul(fit.flux.transmission)
      }
      if(optics.diffraction)caught=fit.flux.caughtMiss
    }else{
      // Original cylinder pair retained for the directional ablation.
      // The old highlights now occupy a fraction of the slab budget.
      r=old.front.mul(gain.surface).mul(.45).add(.81)
      t=old.back.mul(gain.higher).mul(1.22).add(.84)
    }
    return {r,t,caught,wave:gain.surface.add(gain.higher).mul(.5)}
  }
  const u=family(frame.warp),v=family(frame.weft)
  // Both faces see the same yarn IDs, in the opposite order. For a
  // crossing, a ray arriving from behind first meets the lower thread.
  // Where only one family is present, it retains the entire allocation.
  const weights=optics.joint&&frame.intersection||frame
  const mean=weights.warpWeight.add(weights.otherWeight).mul(.5)
  const average=optics.joint?mean:float(.5)
  const incident=optics.direct?mix(weights.otherWeight,weights.warpWeight,
    smoothstep(-.18,.18,frame.warp.local(light).y)):weights.warpWeight
  const top=optics.direct?incident:mix(average,incident,.45)
  // Transmission sees both faces. Their mean is unchanged by reversing
  // the light and the receiver. If a weft is absent, the lower face
  // is still the same warp, not the mathematical complement of its area.
  const both=optics.direct?incident:mix(average,mean,.45)
  const merge=(key,w=top)=>mix(v[key],u[key],w)
  return {r:merge('r'),t:merge('t',both),caught:merge('caught',both),wave:merge('wave')}
}
