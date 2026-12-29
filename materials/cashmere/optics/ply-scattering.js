import { atan, dot, float, mix, select, vec2, vec3 } from 'three/tsl'
import { opticsBilinear } from './optical-atlas.js'
import { plyLayout } from './ply-data.js'

const {nx,ny,cx,maxTheta,normAz,fluxAz,sigma,sigmaOffset}=plyLayout
const opticalKnots=sigma.map(x=>Math.log1p(x/sigmaOffset))
const handedness=x=>select(x.lessThan(0),float(-1),float(1))

// wi and wo point away from the cloth. Local X is across the yarn, Y is
// the surface normal, Z the yarn tangent. h is signed in this same X.
//
// Each direction result is pi times a normalized BSDF. A Lambertian of
// unit reflectance therefore returns 1. The caller supplies |N.wi| once.
// R is evaluated on the incident side and T on the opposite side by
// mirroring wo.y, so a smooth two-sided lighting blend can use both.
//
// Optional sigmaA is a scalar or RGB fibre absorption coefficient (mm^-1).
// In direct mode the fitted fluxes replace the corresponding KM budgets.
// RGB shares one angular distribution. Transmission excludes clear.
export function evaluatePlyScattering({wi,wo,h,multi=true,lobes=4,sigmaA=null,lookup=opticsBilinear}){
  const row=[2,4,8].indexOf(lobes)
  if(row<0)throw RangeError('Higher-order ply lobes must be 2, 4 or 8')
  const variant=multi?1:0
  const flip=handedness(h)
  const theta=wi.z.abs().saturate().asin()
  const tx=theta.mul((nx-1)/maxTheta).min(nx-1)
  const ty=h.abs().saturate().asin().mul((ny-1)*2/Math.PI).min(ny-1)
  // The trace covers the first 78 degrees. At a pole the azimuth is
  // undefined. Approach the central azimuth continuously beyond the scan.
  const lx=wi.x.mul(flip),ly=wi.y.abs().add(theta.sub(maxTheta).max(0).mul(.6)).max(1e-7)
  const az=atan(lx,ly).mul(1/Math.PI).add(.5).saturate()
  const inv=lx.mul(lx).add(ly.mul(ly)).inverseSqrt()
  const s=lx.mul(inv),c=ly.mul(inv)
  const x=wo.x.mul(flip),y=wo.y.abs(),z=wo.z.mul(handedness(wi.z))
  const r=vec3(c.mul(x).sub(s.mul(y)),s.mul(x).add(c.mul(y)),z)
  const t=vec3(c.mul(x).add(s.mul(y)),s.mul(x).sub(c.mul(y)),z)
  const pair=axis=>vec2(dot(r,axis),dot(t,axis))
  const u=tx.mul(.5).add(variant*30*cx),v=ty.mul(.5).add(6*ny)

  // Yu et al. eq. 4. Stretched X,Y encode both widths. Their cross
  // product already contains sqrt(muX*muY), absorbed into the coefficient.
  // Bilinear interpolation acts on the same two vectors used by the fit.
  function lobe(index,tail){
    const p=lookup(u.add(index*2*cx),v)
    const q=lookup(u.add((index*2+1)*cx),v)
    const a=pair(p.xyz),b=pair(q.xyz)
    const axis=pair(p.xyz.cross(q.xyz)).max(0)
    const value=a.mul(a).add(b.mul(b)).negate().exp().mul(axis).mul(p.w)
    return tail?value.add(q.w):value
  }
  const surface=lobe(0,true),base=lobes-1
  let higher=lobe(base,true)
  for(let j=1;j<lobes;j++)higher=higher.add(lobe(base+j,false))

  // Fabric hemisphere and beam azimuth differ away from normal incidence.
  // Interpolate between projected integrals for adjacent azimuths. Only
  // the angular table has this third dimension, no nested dynamic branch.
  function azimuthSlice(x0,y0,count){
    const level=az.mul(count-1)
    const i=level.floor().min(count-2)
    const a=tx.add(i.mul(nx)).add(x0),b=ty.add(y0)
    return mix(lookup(a,b),lookup(a.add(nx),b),level.sub(i))
  }
  const d=azimuthSlice(variant*normAz*nx,row*ny,normAz)
  const norm=d.xyz.max(1e-8)
  const extra=lookup(tx.add((2*fluxAz+variant)*nx),ty.add(5*ny))
  const result={
    surfaceReflection:surface.x.div(norm.x),
    higherReflection:higher.x.div(norm.y),
    higherTransmission:surface.y.add(higher.y).div(norm.z),
    surfaceFraction:d.w,
    clear:extra.x,missedEnergy:extra.x,caughtMiss:extra.y
  }
  if(sigmaA===null)return result
  const absorption=typeof sigmaA==='number'?float(sigmaA):sigmaA
  function group(j){
    const slot=variant*4+j
    return azimuthSlice((slot%3)*fluxAz*nx,(3+Math.floor(slot/3))*ny,fluxAz)
  }
  const a=group(0),b=group(1),f=group(2),g=group(3)
  // S.10–S.12 adapted to log(1+sigma/offset). The raw path-length
  // distribution is steepest near zero. Preserve convexity and the eight
  // measured knots, sharing the same interpolation weights across R,T.
  const optical=absorption.max(0).mul(1/sigmaOffset).add(1).log()
  const weights=opticalKnots.slice(1).map((end,i)=>
    optical.sub(opticalKnots[i]).mul(1/(end-opticalKnots[i])).saturate())
  function fit(lo,hi){
    const knots=[lo.x,lo.y,lo.z,lo.w,hi.x,hi.y,hi.z,hi.w]
    return weights.reduce((sum,w,i)=>sum.add(w.mul(knots[i+1].sub(knots[i]))),lo.x)
  }
  result.reflection=fit(a,b)
  result.transmission=fit(f,g)
  // Surface-only paths never entered a fibre, so their flux is independent
  // of dye absorption. Their fraction of the *remaining* reflection grows.
  result.surfaceFraction=d.w.mul(a.x).div(result.reflection.max(1e-8)).saturate()
  return result
}
