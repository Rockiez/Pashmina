import { asin, atan, dot, float, hash, mix, smoothstep, step, uint, vec2, vec3 } from 'three/tsl'
import { opticsBilinear } from './optical-atlas.js'
import { FIBRE_MM, SEGMENT_MM, WAVE_HEIGHT, WAVE_LAST, WAVE_ROW, WAVE_WIDTH } from './wave-data.js'

const texelsPerRadian=WAVE_WIDTH/(2*Math.PI)

// Local vectors point away from the fibre. X is transverse, +Y the
// incident-side reference normal, Z along the yarn. All derivatives (if
// used) arrive as widths, from continuous coordinates before POM/branches.
export function waveGains({wi,wo,yarnId,alongMM,pixelMM,sourceRad=0,angularRad=0,
  defocus=0,strength=.08,paired=false,face=null}){
  const segment=alongMM.mul(1/SEGMENT_MM)
  const f=smoothstep(0,1,segment.fract())
  const family=yarnId.x.toInt().toUint().mul(uint(73856093))
    .add(yarnId.y.toInt().toUint().mul(uint(19349663)))
  const phase=k=>{
    const key=family.add(segment.floor().add(k).toInt().toUint().mul(uint(83492791)))
    return vec2(hash(key),hash(key.bitXor(uint(1597334677))))
  }
  const a=phase(0),b=phase(1)
  const cone=float(sourceRad).pow(2).add(float(angularRad).pow(2).mul(1/12))
    .mul(3*texelsPerRadian**2)

  function field(w,surface){
    // Equirectangular samples wrap after adding the material-space seed.
    // Broaden the longitudinal footprint near either pole and converge to
    // the mean there, avoiding atan2(0,0) and a discontinuous azimuth.
    const pole=dot(w.xy,w.xy)
    const x=w.x.add(step(pole,1e-9))
    const angle=vec2(atan(w.y,x).mul(1/(2*Math.PI)),asin(w.z.clamp(-1,1)).mul(1/Math.PI))
    const lod=cone.mul(pole.max(.001).reciprocal().add(1).mul(.5))
      .add(1).log2().mul(.5).min(WAVE_LAST+1)
    const level=lod.floor().min(WAVE_LAST)
    const height=level.negate().exp2().mul(WAVE_HEIGHT)
    const coarse=step(.5,level)
    const base=vec2(coarse.mul(WAVE_WIDTH+1),coarse.mul(level.add(WAVE_HEIGHT-1)
      .sub(height.mul(2))).add(WAVE_ROW))
    const sample=offset=>{
      const p=angle.add(offset).fract().mul(height).mul(vec2(2,1)).add(base)
      const rg=opticsBilinear(p.x,p.y)
      return surface?rg.rb:rg.ga
    }
    const value=mix(sample(a),sample(b),f)
    return mix(value.x,value.y,lod.sub(level)).sub(1).mul(smoothstep(.001,.04,pole))
  }

  // Yu et al., supplemental S.39–S.40. Cancel the normalization of H
  // analytically. The reflection detail vanishes smoothly for wi = -wo.
  const sum=wi.add(wo),squared=dot(sum,sum)
  const canonical=sum.mul(sum.y.mul(2).div(squared.max(1e-8))).sub(vec3(0,1,0))
  const surface=field(canonical,true).mul(smoothstep(.0001,.04,squared))
  const common=w=>paired&&face?w.mul(vec3(face.sign(),face.sign(),1)):w
  const higher=field(common(wo),false)

  // Restore the variance of two independent segment samples in a blend,
  // then average over unresolved fibre counts and the lens footprint.
  const widths=pixelMM.div(vec2(FIBRE_MM,SEGMENT_MM))
  const count=widths.mul(widths).add(1)
  const blendVariance=f.mul(f).add(f.oneMinus().pow(2))
  const fade=smoothstep(.21,.72,pixelMM.x.max(pixelMM.y)).oneMinus()
    .mul(float(defocus).saturate().oneMinus())
  const contrast=float(strength).clamp(0,.5).mul(fade)
    .div(blendVariance.mul(count.x.mul(count.y).sqrt()).sqrt())
  let higherGain=higher.mul(contrast)
  if(paired){
    // The outgoing-only experiment is stationary, but swaps badly under
    // white illumination. Correlate the centred higher-order response
    // with the same field at the incoming direction. The signed product
    // has the same value in reverse. Bound the pre-BSDF contrast smoothly
    // (at most 4.5*strength), even under an arbitrarily small emitter.
    const incoming=field(common(wi),false)
    const product=higher.mul(incoming).mul(1.84).div(blendVariance)
    const gain=product.mul(product.mul(product).mul(1/(4.5*4.5)).add(1).inverseSqrt())
    higherGain=gain.mul(contrast).mul(blendVariance.sqrt())
    if(face)higherGain=higherGain.mul(smoothstep(.02,.29,face.abs()))
  }
  return {
    surface:surface.mul(contrast).add(1),higher:higherGain.add(1),
    raw:surface.add(1)
  }
}
