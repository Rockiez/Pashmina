// Two opposing fluxes. Coefficients are per mm, path in mm. Transparent
// unscattered transmission C is part of T. Both ports use the same units.
export function medium(sigmaA,sigmaS,pathMM,g=.18){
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
