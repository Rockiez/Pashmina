import { dot, float, mix, smoothstep, vec2, vec3 } from 'three/tsl'
import { opticsBilinear } from './optical-atlas.js'
import { BEAM_CUT_MM, DIFFRACTION_ROW, EDGE_STEPS, GAP_STEPS } from './diffraction-data.js'

// wi and wo point away. The aperture lies in XZ with normal Y. X and Z
// are the two *gap* axes, independent of the order of the crossing yarns.
// offsetMM is the beam centre relative to the aperture centre. A positive
// edgeDistanceMM denotes penetration into the nearest ply. missed is the
// conditional survival probability after interception by adjacent plies.
export function diffractionKernel({gapWidthMM,offsetMM,edgeDistanceMM,edgeAxis=0,
  wo,mode='beam',missed=1,resolve=1}){
  const detail=float(resolve).saturate()
  const half=gapWidthMM.max(.002).mul(.5)
  const offset=offsetMM?offsetMM.abs().mul(detail):vec2(0)
  const left=half.add(offset).clamp(0,BEAM_CUT_MM).mul((GAP_STEPS-1)/BEAM_CUT_MM)
  const right=half.sub(offset).clamp(0,BEAM_CUT_MM).mul((GAP_STEPS-1)/BEAM_CUT_MM)
  function axis(a,b,width){
    if(mode==='sinc'){
      const coordinate=width.clamp(.002,.2).mul(500).log2().mul((EDGE_STEPS-1)/Math.log2(100))
      return opticsBilinear(coordinate.add(GAP_STEPS),float(DIFFRACTION_ROW+1))
    }
    return opticsBilinear(a,b.add(DIFFRACTION_ROW))
  }
  // RG = core and wing sigmas in projected directions. B = wing mass.
  // A = effective sigma for a five-tap sample of a finite rear image.
  const x=axis(left.x,right.x,gapWidthMM.x),z=axis(left.y,right.y,gapWidthMM.y)
  const d=float(edgeDistanceMM??-.02)
  const edge=opticsBilinear(d.clamp(0,BEAM_CUT_MM)
    .mul((EDGE_STEPS-1)/BEAM_CUT_MM).add(GAP_STEPS),float(DIFFRACTION_ROW))
  const walls=offset.sub(half)
  const axisWeight=offsetMM?smoothstep(-.002,.002,walls.y.sub(walls.x)):float(edgeAxis)
  const edgeSigma=mix(edge.rg,edge.gr,axisWeight)
  // Split a pre-existing clear flux. In the open gap the four-wall kernel
  // already includes the nearest edge. At a corner interpolate both axes.
  const edgeFraction=smoothstep(0,.002,d).mul(edge.b.mul(2))
    .mul(float(missed).saturate()).mul(detail)
  const depthSigma=vec2(x.a,z.a)
  const variance=mix(depthSigma.mul(depthSigma),edgeSigma.mul(edgeSigma),edgeFraction)
  // Tangent slopes per unit change of local X or Z direction cosine.
  // Bound the grazing estimate in the rear-image approximation only.
  const slope=wo.xz.div(wo.y.abs().max(.15))
  const sigma=variance.mul(slope.mul(slope).add(1)).sqrt()
  return {
    sigma,offset:sigma.mul(Math.sqrt(3)),weights:vec3(1/3,1/6,1/6),
    core:vec2(x.r,z.r),wing:vec2(x.g,z.g),wingWeight:vec2(x.b,z.b),
    edgeFraction,edgeSigma
  }
}

// Normalized convolution with a circular Gaussian window. Its spatial
// profile, spectrum and visibility still come from the existing light.
// Omit kernel to sample the same light in straight-through mode.
export function diffractedWindow({kernel,wi,wo,sourceRad=.16}){
  const s2=float(sourceRad).max(.0001).pow(2)
  const facing=dot(wi,wo).negate().clamp(-1,1)
  const gate=smoothstep(0,.015,wi.y.mul(wo.y).negate()).mul(smoothstep(-.1,.05,facing))
  if(!kernel){
    const delta=wi.add(wo)
    return dot(delta,delta).div(s2).mul(-.5).exp().mul(gate)
  }
  // Project an angular source onto the aperture. Full 2x2 covariance,
  // including the shear for a source tilted across both gap axes.
  const q=wi.add(wo.mul(facing)).xz.mul(float(2).div(facing.add(1).max(.01)).sqrt())
  const q2=q.mul(q),n2=wo.y.mul(wo.y)
  const projected=wo.xz.mul(wo.xz).add(n2).mul(s2)
  const projection=dot(wo.xz,q)
  const base=projection.mul(projection).add(q2.x.add(q2.y).mul(n2)).mul(s2)
  const power=s2.mul(wo.y.abs())
  function response(variance){
    const det=power.mul(power).add(dot(variance,projected))
      .add(variance.x.mul(variance.y)).max(1e-21)
    const quadratic=base.add(dot(q2.yx,variance))
    return quadratic.div(det).mul(-.5).exp().mul(power).div(det.sqrt())
  }
  const a=kernel.core.mul(kernel.core),b=kernel.wing.mul(kernel.wing),p=kernel.wingWeight
  const near=mix(response(a),response(vec2(b.x,a.y)),p.x)
  const far=mix(response(vec2(a.x,b.y)),response(b),p.x)
  const edge=response(kernel.edgeSigma.mul(kernel.edgeSigma))
  return mix(mix(near,far,p.y),edge,kernel.edgeFraction).mul(gate)
}
