// CPU reference for a pair of opposing *fluxes*. No renderer dependencies.
// Units: path and MFP in mm, coefficients in mm^-1. R,T include incidence
// over the projected hemisphere. C is the discrete part of T, not extra T.
export const depthMM=.49,phaseG=.18
export const reversal=(1-phaseG)/2
export const finitePath=mu=>1/Math.sqrt(.88*mu*mu+.12)
export function slabMass({ratio=1,packing=1,contact=0}={}){
  const squeeze=1-.16*Math.min(Math.abs(contact)/.012,1)
  const d=depthMM*ratio*squeeze,rho=packing/squeeze
  return {d,rho,mass:d*rho/depthMM}
}
export function medium(sigmaA,sigmaS,pathMM,g=phaseG){
  if(!(sigmaA>=0&&sigmaS>=0&&pathMM>=0&&Math.abs(g)<=1))throw RangeError('Invalid two-stream medium')
  const sigmaT=sigmaA+sigmaS,tau=sigmaT*pathMM
  const k=sigmaA*pathMM,b=(1-g)*.5*sigmaS*pathMM
  const z=Math.sqrt(k*(k+2*b)),e=Math.exp(-z)
  const f=z>1e-6?-Math.expm1(-2*z)/(2*z):1-z+z*z*(2/3)
  const den=1+(k+b-z)*f
  const R=b*f/den,T=e/den,C=Math.exp(-tau)
  return {R,T,Rrev:R,Trev:T,C,tau,mfp:sigmaT?1/sigmaT:Infinity}
}
export const reversePort=p=>({R:p.Rrev,T:p.Trev,Rrev:p.R,Trev:p.T,C:p.C})
export function vertical(a,b){
  const d=1-a.Rrev*b.R
  // For two perfectly reflecting lossless boundaries there is no entry.
  // Do not replace a *small*, nonzero d by a large arbitrary epsilon.
  if(d<=0)return {R:a.R,Rrev:b.Rrev,T:0,Trev:0,C:0}
  return {R:a.R+a.T*b.R*a.Trev/d,T:a.T*b.T/d,
    Rrev:b.Rrev+b.Trev*a.Rrev*b.T/d,Trev:b.Trev*a.Trev/d,C:a.C*b.C}
}
export function horizontal(weighted){
  const p={R:0,Rrev:0,T:0,Trev:0,C:0}
  let total=0
  for(const [weight,port] of weighted){
    if(!(weight>=0))throw RangeError('Area cannot be negative')
    total+=weight
    for(const k in p)p[k]+=weight*port[k]
  }
  if(!(total>0))throw RangeError('Empty area')
  for(const k in p)p[k]/=total
  return p
}
// Supplemental S.20–22. The second-hit response is conditional, and is
// used on every further bounce. This *replaces* vertical(top,bottom).
export function conditional(top,other){
  const d=(1-other.R)*(1+other.R)
  const T=d>0?top.T*other.T/d:0
  const R=top.R+other.R*T
  return {R,T,Rrev:R,Trev:T,C:top.C*other.C}
}

// Analytic inverse of a finite, symmetric two-flux slab. The supplied
// targets are linear front and back flux fractions of a virtual strand.
export function invertRT(R,T,D=depthMM){
  if(!(T>0&&R>=0&&R+T<=1&&D>0))throw RangeError('Invalid reference R/T')
  if(R===0)return {sigmaA:-Math.log(T)/D,sigmaS:0}
  const a=(1+R*R-T*T)/(2*R),b=Math.sqrt(Math.max(0,a*a-1))
  const B=b>1e-8?Math.asinh(b*R/T)/b:R/T
  return {sigmaA:(a-1)*B/D,sigmaS:B/(D*reversal)}
}

// k and b are normal optical depths, already including local packing. The
// shallow, dyed nap has a lower absorber fraction than the tightly spun
// centre. Fractions sum to one for BOTH K and B. Scattered light into a
// second yarn has a broader angular distribution than a direct hit.
export const strata=[
  {name:'face',absorb:.027,reverse:.072},
  {name:'yarn',absorb:.940,reverse:.882},
  {name:'back',absorb:.033,reverse:.046}
]
const conditionalPath=Array.from({length:32},(_,i)=>finitePath(Math.sqrt((i+.5)/32)))
  .reduce((s,x)=>s+x,0)/32
// Mix ballistic and cosine-diffuse travel after the first hit. For a
// non-scattering medium the path must be exactly the direct path.
export function layers(k,b,crossed=false,blend=false){
  function part(ki,bi){return medium(ki,bi/reversal,1)}
  if(blend)return part(k,b)
  const [front,core,back]=strata.map(p=>part(k*p.absorb,b*p.reverse))
  let inside=core
  if(crossed){
    const m=(conditionalPath-1)*(-Math.expm1(-b*strata[1].reverse*.5/reversal))+1
    const a=k*strata[1].absorb*.5,s=b*strata[1].reverse*.5
    inside=conditional(part(a,s),part(a*m,s*m))
    // The uncollided component traverses the original path. At extremely
    // high absorption the conditional estimate may fall below it. Keep the
    // uncollided population separate and only condition deflected photons.
    const C=core.C
    const scaled=inside.C<1?(1-C)/(1-inside.C):0
    const T=C+(inside.T-inside.C)*scaled,R=inside.R*scaled
    inside={R,T,C,Rrev:R,Trev:T}
  }
  return vertical(front,vertical(inside,back))
}
export const tileSize=160,absorptionExtent=42,reverseExtent=24
export const layerLayout={x:0,y:136,size:tileSize,absorptionExtent,reverseExtent}
export function tableCell(x,y,index){
  const k=absorptionExtent*(x/(tileSize-1))**2
  const b=reverseExtent*(y/(tileSize-1))**2
  const {R,Rrev,T,C}=layers(k,b,index===1,index===2)
  return [R,Rrev,T,C]
}
