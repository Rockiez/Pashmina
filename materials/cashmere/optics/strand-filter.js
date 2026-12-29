import { dot, mix, smoothstep, vec2, vec3 } from 'three/tsl'
import { strandLevels,texelMM,period } from './brushed-strands.js'
import { opticsBilinear } from './optical-atlas.js'

// A 3D growing shell is still rendered as real curves. This sample
// represents only the densely brushed, unresolved strands beneath them.
// Two non-aligned periods keep 6 mm motifs out of the long silk-like folds.
export function strandFilter({frame,at,defocus}){
  const lod=frame.mmPerPixel.div(texelMM).max(1).log2().add(defocus.mul(1.42)).min(5)
  const level=lod.floor().min(3)
  const slice=index=>{
    let coord=vec3(...strandLevels[0])
    for(let j=1;j<strandLevels.length;j++)coord=index.greaterThan(j-.5).select(vec3(...strandLevels[j]),coord)
    return coord
  }
  const s0=slice(level),s1=slice(level.add(1))
  const point=(p,l)=>{
    const pixel=p.fract().mul(l.z).add(l.xy).add(.5)
    return opticsBilinear(pixel.x,pixel.y)
  }
  const axis=p=>mix(point(p,s0),point(p,s1),lod.sub(level).min(1))
  const p=at.div(period)
  const lay=vec2(p.x.add(p.y.mul(.16)),p.y.sub(p.x.mul(.16)))
  const cross=vec2(p.y.mul(.83).sub(p.x.mul(.21)),p.x.mul(.9).add(p.y.mul(.21)))
  const a=axis(lay),b=axis(cross)
  // Recover slopes of raised, brushed fibre bundles at the *same* mip
  // level as their coverage. A 13 µm mean change in cover plus lifted
  // ends, with the distance between the two samples in millimetres.
  // No screen-space derivatives of the parallax hit or of shading.
  const radius=lod.exp2().mul(texelMM)
  const slope=step=>{
    const d=step.mul(radius.div(period))
    const delta=axis(lay.sub(d)).sub(axis(lay.add(d)))
    return dot(delta.ra,vec2(.013,.023)).div(radius.mul(2))
  }
  const grad=vec2(slope(vec2(1,-.16)),slope(vec2(.16,1)))
  const falloff=smoothstep(3.1,5,lod).oneMinus()
  return {
    slope:grad.mul(dot(grad,grad).mul(5.6).add(1).inverseSqrt()).mul(falloff),
    extent:a.r.mul(.72).add(b.r.mul(.28)).mul(falloff),
    curl:a.a.mul(.79).add(b.a.mul(.21)).mul(falloff),
    orientation:a.gb.mul(.68).sub(b.gb.mul(.32)).mul(falloff)
  }
}
