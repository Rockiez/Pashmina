import calibration from './crossing.json' with {type:'json'}
import { Color } from 'three/webgpu'
import { float, mix, smoothstep, vec3 } from 'three/tsl'
import { depthMM, phaseG, reversal, layerLayout } from './transport.js'
import { palette, recipes } from './pigments.js'
import { opticsBilinear } from './optical-atlas.js'

// Interpolate recipes in the same linear RGB triangle as the dye control.
// The control only chooses measured/design samples. Its RGB numbers never
// serve as extinction coefficients.
const [white,red,blue]=[0xffffff,0xa4513f,0x495f6f].map(h=>new Color(h))
const ax=red.r-white.r,ay=red.g-white.g,bx=blue.r-white.r,by=blue.g-white.g
const determinant=ax*by-ay*bx
export function dyeWeights(tint){
  const x=tint.r.sub(white.r),y=tint.g.sub(white.g)
  const m=x.mul(by).sub(y.mul(bx)).div(determinant).saturate()
  const i=y.mul(ax).sub(x.mul(ay)).div(determinant).saturate()
  return vec3(m.add(i).oneMinus().max(0),m,i)
}
export const rawFibre=[
  [.04,.12,.38],[3.5,16,20],[22,12.5,8]
]
function mixture(weights,samples){
  return vec3(...samples[0]).mul(weights.r)
    .add(vec3(...samples[1]).mul(weights.g)).add(vec3(...samples[2]).mul(weights.b))
}
export function tipAbsorption(tint){return mixture(dyeWeights(tint),rawFibre)}
export function textileSlab({tint,mask,dense,ratio,packing,contact,side,optics}){
  const weights=dyeWeights(tint)
  const get=(index,key)=>mixture(weights,recipes.map(row=>palette[row[index]][key]))
  const sq=contact.abs().div(.012).saturate()
  const scale=sq.mul(-.16).add(1)
  const local=optics.localThickness
  const thicknessMM=(local?ratio:float(1)).mul(depthMM).mul(scale)
  // Preserve areal mass at any contact depth. Packing is the density
  // before touch. It contains neither d nor a second compression term.
  const packingDensity=(local?packing:float(1)).div(scale)
  const path=thicknessMM.mul(packingDensity)
  const a=get(0,'sigmaA'),s=get(0,'sigmaS')
  const dye={k:a.mul(path),b:s.mul(reversal).mul(path)}
  const recipe=mask?.div(mask.r.add(mask.g).add(mask.b).max(.00001))
  const region=key=>get(1,key).mul(recipe.r).add(get(2,key).mul(recipe.g)).add(get(3,key).mul(recipe.b))
  // Compact motifs on ivory and the open coloured floats on indigo
  // use different local areal densities.
  const inlayMass=path.mul(weights.r.mul(.37).add(.884))
  const inlay=mask?{k:region('sigmaA').mul(inlayMass),b:region('sigmaS').mul(reversal).mul(inlayMass)}:null
  const k=mask?mix(dye.k,inlay.k,dense):dye.k,b=mask?mix(dye.b,inlay.b,dense):dye.b
  const fibreA=mixture(weights,rawFibre)
  const plyA=mask?mix(fibreA,region('sigmaA').mul(3.3*1.13).mul(path).min(24),dense):fibreA
  return {dye,inlay,dense,side,thicknessMM,packingDensity,phaseG,plyA,
    sigmaA:k.div(path),sigmaS:b.div(path.mul(reversal)),k,b,tau:k.add(b.div(reversal)),squeeze:sq}
}
const {size,x,y,absorptionExtent,reverseExtent}=layerLayout
// R and Rrev are kept independently. The outer fibres and the two
// successive interior collisions have different layer boundaries.
export function slabSample(k,b,layer=0){
  const u=k.div(absorptionExtent).saturate().sqrt().mul(size-1).add(x+size*layer)
  const v=b.div(reverseExtent).saturate().sqrt().mul(size-1).add(y)
  return opticsBilinear(u,v)
}
const sample=(p,scale,layer)=>{
  const k=p.k.mul(scale),b=p.b.mul(scale)
  const r=slabSample(k.r,b.r,layer),g=slabSample(k.g,b.g,layer),z=slabSample(k.b,b.b,layer)
  return {R:vec3(r.x,g.x,z.x),Rrev:vec3(r.y,g.y,z.y),T:vec3(r.z,g.z,z.z),C:vec3(r.w,g.w,z.w)}
}
const interpolate=(a,b,q)=>({R:mix(a.R,b.R,q),Rrev:mix(a.Rrev,b.Rrev,q),T:mix(a.T,b.T,q),C:mix(a.C,b.C,q)})
// Free fibre ends bridge a nominally open hole. The total substrate
// thickness is distinct from the much shorter line integral of the
// sparse undercoat. A Poisson screen diverts intercepted paths back to
// the dyed textile closure. The raw joint aperture remains observable.
export function gapSurvival(state,variation=float(0)){
  const depth=state.thicknessMM.mul(state.packingDensity).div(depthMM).mul(1.74)
  return depth.mul(variation.mul(1.8).add(1).max(.35)).negate().exp()
}
// Ratios from the actual two-sided relief at 512² positions. Optical
// thickness is already present in both skins. Reserve one area-weighted
// sheet of material, including where two compressed yarns cross.
export const {crossMean,singleMass,doubleMass}=calibration
export const lengthLimit=1.62
const average=1/(1+lengthLimit)
export function transit(mu){
  const square=mu.mul(mu).saturate(),end=1/(lengthLimit*lengthLimit)
  return square.mul(1-end).add(end).inverseSqrt().sub(1).div(lengthLimit-1).saturate()
}
// Two endpoint approximation of the finite chord. In the oblique limit
// the open projected area goes to zero and both yarns can be hit. Work
// with probabilities of the joint event, never a doubled sheet optical
// depth. Endpoint interpolation commutes with area weighting.
export function textilePorts(state,{optics,cross,open,resolved=null}){
  const {dye,inlay,side,dense}=state
  const face=side.mul(.5).add(.5)
  function at(grazing){
    // Account for the longer footprint of an oblique ray within an
    // existing crossing. With either family absent this term vanishes.
    const sweep=optics.joint?smoothstep(0,.649,cross).mul(.49):.49
    const local=grazing?mix(cross,float(1),sweep):cross
    // An out-of-focus footprint or a subpixel pair of warp AND weft
    // can include several intersections. Integrate before interpolation.
    const mean=grazing?calibration.grazing:crossMean
    const area=optics.joint&&resolved?mix(float(mean),local,resolved):local
    const path=grazing?lengthLimit:1
    function thread(p){
      if(optics.blend)return sample(p,path,2)
      if(!optics.interreflection)return sample(p,path,0)
      const single=sample(p,path*singleMass,0),coupled=sample(p,path*doubleMass,1)
      return interpolate(single,coupled,area)
    }
    const base=thread(optics.blend?state:dye)
    const p=inlay&&!optics.blend?interpolate(base,thread(inlay),dense):base
    const gap=grazing?float(0):open
    const hit=gap.oneMinus()
    const R=mix(p.Rrev,p.R,face).mul(hit)
    const Rrev=mix(p.R,p.Rrev,face).mul(hit)
    const C=p.C.mul(hit).add(gap)
    const T=p.T.sub(p.C).max(0).mul(hit)
    return {R,Rrev,C,T,gap}
  }
  const a=at(false),b=at(true)
  function direction(mu){
    const t=transit(mu)
    const q=interpolate(a,b,t)
    return {...q,gap:mix(a.gap,b.gap,t),total:q.C.add(q.T)}
  }
  return {a,b,direction,mean:interpolate(a,b,average)}
}
// Preserve reciprocity of the diffuse angular closure. Split off a
// direction-independent budget for each normalized ply distribution.
// For the remainder E, integral(Ei Eo / mean(Eo)) = Ei. Both endpoints
// are non-negative even at the rim or in an empty hole.
function component(a,b,i,o,avg,fraction){
  const shaped=a.min(b).mul(fraction)
  const diffuse=i.sub(shaped).mul(o.sub(shaped)).div(avg.sub(shaped).max(1e-8))
  return {shaped,diffuse}
}
export function scatterBudget(ports,entry,exit){
  const {a,b,mean}=ports
  return {
    reflection:component(a.R,b.R,entry.R,exit.R,mean.R,.34),
    transmission:component(a.T,b.T,entry.T,exit.T,mean.T,.68)
  }
}
