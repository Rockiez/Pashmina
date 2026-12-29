import { dot, float, select, smoothstep } from 'three/tsl'
import { textileSlab, tipAbsorption } from './textile-slab.js'

// Physical diameter in mm, shared by the black swatch and the one-sample
// line shader. A segment already integrates its projected LENGTH. Its
// transverse coverage is the only remaining geometric factor.
export const FIBRE_MM=.015
export const tipLimit=.11
export const tipFade=pixelMM=>smoothstep(.047,tipLimit,pixelMM).oneMinus()
  .mul(smoothstep(.012,.048,pixelMM).mul(-.47).add(.97))
const main={cap:.24,low:.007,high:.031,scale:1}
const down={cap:.166,low:.045,high:.185,scale:1}
const turn={...down,scale:.32}
const groups={body:main,hem:main,down,turn}
export const ramp=(lo,hi,x)=>{
  const t=Math.min(1,Math.max(0,(x-lo)/(hi-lo)))
  return t*t*(3-2*t)
}

// Effective width in mm = one raster pixel × opacity at unit taper.
// For wide shots the disappearing fraction is returned to the coat.
export function lineMM(px,kind){
  const {low,high,cap,scale}=groups[kind]
  return FIBRE_MM*ramp(low,high,px)*scale/Math.sqrt(1+(px/cap)**2)*
    (kind==='turn'?ramp(.082,.235,px):1)
}

export function lineMMNode(px,kind){
  const {low,high,cap,scale}=groups[kind]
  const d=px.div(cap)
  const width=smoothstep(low,high,px).mul(FIBRE_MM*scale).div(d.mul(d).add(1).sqrt())
  return kind==='turn'?width.mul(smoothstep(.082,.235,px)):width
}

export function lineOpacity(px,mask,turning){
  const width=turning?lineMMNode(px,'turn'):
    select(mask.y.lessThan(0),lineMMNode(px,'down'),lineMMNode(px,'body'))
  return width.mul(px.div(FIBRE_MM)).mul(mask.x).mul(mask.y.abs())
}

// A low-order, reciprocal fibre phase, normalised to a spherical mean of
// one. u and v are the axial cosines of two OUTWARD unit vectors, not
// cosine factors for the backing cloth. No singular half-vector at L=-V.
const axial=.41,forward=.28,second=.19
export function linePhase(u,v,lv,sharpness=1){
  return 1+sharpness*(second*.25*(3*u*u-1)*(3*v*v-1)-axial*u*v-forward*lv)
}
export function linePhaseNode(t,l,v,pressure){
  const a=dot(t,l),b=dot(t,v),p=x=>x.mul(x).mul(3).sub(1)
  const gain=p(a).mul(p(b)).mul(.25*second).sub(a.mul(b).mul(axial)).sub(dot(l,v).mul(forward))
  return float(1).add(gain.mul(pressure.mul(-.55).add(1)))
}

// A ray crossing an isolated circular strand sees mean path area / width.
// Take the single-ply recipe at reference packing, not the whole slab's
// transmittance. Patterned hairs reuse the root's thread mask and no LUT.
export function freeFibreTint(tint,mask,dense){
  const sigma=mask?textileSlab({tint,mask,dense,contact:float(0),optics:{localThickness:false}}).plyA
    :tipAbsorption(tint)
  return sigma.mul(-Math.PI*FIBRE_MM/4).exp()
}

// incident is the root's broad illumination, rear is the coloured light
// through both blocking folds at the actual tip. Zero sources give zero
// radiance without a post-shading black override.
export function lineRadiance({axis,view,key,sun,pressure,dye,incident,rear,width,grazing}){
  const front=linePhaseNode(axis,key,view,pressure)
  const back=linePhaseNode(axis,sun,view,pressure)
  const shelter=pressure.mul(-.31).add(1)
  const diffuse=dye.max(0).pow(.84).mul(incident).mul(front).mul(.73)
  const exposed=grazing.mul(.41).add(smoothstep(.58,1.45,width).mul(.36)).add(.215)
  return diffuse.add(rear.mul(exposed).mul(back).mul(shelter))
}
