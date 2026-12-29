import { dot, float, mix, positionView, smoothstep, vec2, vec3, vec4 } from 'three/tsl'
import { ENDS, PICKS, THICKNESS } from '../loft.js'
import { twillDetails } from './optical-atlas.js'

// One repeat of the ordered 2/2 structure. +U runs along warp and +V
// along weft. All coordinates below are in mm or pitch units. Direction
// derivatives must be computed before angular or visibility branches.
export const pitch=[1/PICKS,1/ENDS]
const unit=x=>x.mul(dot(x,x).max(1e-18).inverseSqrt())
const edgeCover=(r,x,taper,extent)=>smoothstep(0,extent,r.add(taper).sub(x))
  .mul(smoothstep(0,.076,float(.5).sub(x)))
function yarnAxes(n,rest,backup){
  const du=rest.dFdx(),dv=rest.dFdy()
  const dx=positionView.dFdx(),dy=positionView.dFdy()
  const det=du.x.mul(dv.y).sub(du.y.mul(dv.x))
  const ax=dx.mul(dv.y).sub(dy.mul(du.y)).mul(det.sign())
  const ay=dy.mul(du.x).sub(dx.mul(dv.x)).mul(det.sign())
  const tangent=ax.sub(n.mul(dot(n,ax)))
  const scale=dot(tangent,tangent)
  // In the roundover the transverse coordinate may collapse to a line.
  // Preserve the longitudinal frame rather than normalizing a zero.
  const where=smoothstep(1e-21,2e-18,scale)
  const orthogonal=backup.sub(n.mul(dot(n,backup)))
  const fallback=mix(vec3(1,0,0),vec3(0,1,0),n.x.abs().greaterThan(.86).select(1,0))
  const alt=mix(unit(fallback.cross(n)),unit(orthogonal),smoothstep(.0001,.001,dot(orthogonal,orthogonal)))
  const t=unit(mix(alt,unit(tangent),where))
  const b=unit(n.cross(t))
  return {warp:t,weft:b.mul(dot(ay,b).lessThan(0).select(-1,1))}
}

// Conditional probabilities over the area that contains yarn. A true
// opening can still hold a few loose fibres, but it never hits two plies.
// A resolved single warp must not be shaded as part weft, even where it
// covers only a fraction of the footprint. The other face swaps the order.
export function overlap(coverU,coverV,order){
  const both=coverU.mul(coverV),hit=coverU.add(coverV).sub(both)
  const conditional=q=>hit.greaterThan(1e-6).select(q.div(hit.max(1e-6)),.5)
  const warpWeight=conditional(coverU.sub(both.mul(order.oneMinus())))
  const otherWeight=conditional(coverU.sub(both.mul(order)))
  const cross=both.div(hit.max(1e-6))
  return {warpWeight,otherWeight,cross,both}
}

export function yarnFrame({thread,rest,n,v,side,backup,ratio,contact,density,regular=false}){
  const mm=vec2(...pitch)
  const surface=yarnAxes(n,rest,backup)
  // The ID survives flipping. Only which family lies above changes.
  const fine=regular?vec4(0,0,.404,.418):twillDetails(thread.hit)
  const spot=thread.hit.add(fine.xy)
  const id=spot.add(.5).floor()
  const relative=spot.sub(id),x=relative.x.abs(),y=relative.y.abs()
  const ru=fine.z,rv=fine.w
  const fibreWidth=vec2(rv.sub(.0155),ru.sub(.015)).mul(2)
  const projected=fibreWidth.div(thread.span.max(1e-6))
  const footprint=thread.span.mul(mm)
  const resolve=smoothstep(.52,2.7,projected)
  const blend=smoothstep(.64,2.1,projected.min(projected.yx).x)
  const both=resolve.x.mul(resolve.y)
  const rawU=edgeCover(ru,y,.086,.202),rawV=edgeCover(rv,x,.085,.201)
  const coverU=mix(float(.778),rawU,resolve.y),coverV=mix(float(.805),rawV,resolve.x)
  const order=thread.overSignal.mul(.5).add(.5).saturate()
  const intersection=overlap(coverU,coverV,order)
  const crossMass=intersection.both
  const wu=coverU.sub(crossMass.mul(order.oneMinus()))
  const wv=coverV.sub(crossMass.mul(order))
  const conditional=x=>mix(float(.5),x.div(wu.add(wv).max(.001)),smoothstep(.04,.55,wu.add(wv)))
  const warpWeight=conditional(wu)
  const otherWeight=conditional(coverU.sub(crossMass.mul(order)))
  const clearW=fibreWidth.oneMinus().max(.012).mul(mm)
  const gapWidthMM=mix(mm.mul(vec2(.195,.222)),clearW,resolve)
  const gapOffset=spot.fract().sub(.5).mul(mm)
  const walls=gapOffset.abs().sub(gapWidthMM.mul(.5))
  const edgeDistanceMM=walls.x.max(walls.y)
  const edgeAxis=walls.x.lessThan(walls.y).select(1,0)
  const squash=contact.abs().div(.012).saturate()
  const thicknessMM=ratio.mul(THICKNESS).mul(squash.mul(-.16).add(1))
  const mmPerPixel=footprint.x.max(footprint.y)
  const transverse=spot.mul(mm)
  const gap=mix(float(thread.meanOpen),thread.rawOpen,blend)
  const amplitude=smoothstep(.05,.66,side.abs())
  const projectedArea=amplitude.mul(squash.mul(-.24).add(1))
  const openFraction=gap.mul(projectedArea).saturate()
  const meanFraction=projectedArea.mul(thread.meanOpen)
  // Both families are represented explicitly. Derive the face-independent
  // yarn index from its transverse coordinate; the second ID component
  // distinguishes family and ply. The along coordinate stays continuous.
  function family(isWarp){
    const along=isWarp?transverse.x:transverse.y
    const root=isWarp?id.y:id.x
    const period=isWarp?2.86:3.12
    const twistPhase=along.div(period).add(root.mul(.38196601125).fract()).mul(2*Math.PI)
    const transverseH=(isWarp?relative.y.div(ru):relative.x.div(rv)).clamp(-1,1)
    const weight=isWarp?warpWeight:warpWeight.oneMinus()
    const axis=isWarp?surface.warp:surface.weft
    const transverseAxis=unit(n.cross(axis))
    // The front/back change of basis flips the cross-section sign too.
    const h=transverseH.mul(dot(transverseAxis,isWarp?surface.weft:surface.warp).lessThan(0).select(-1,1))
    const yarnId=vec2(root.mul(2).add(isWarp?0:1),isWarp?0:1)
    const local=w=>vec3(dot(w,transverseAxis),dot(w,n),dot(w,axis))
    const wo=local(v)
    const pixelMM=isWarp?footprint.yx:footprint
    const projectedWidth=isWarp?projected.y:projected.x
    return {weight,yarnId,axis,transverseAxis,alongMM:along,twistPhase,h,local,wo,
      pixelMM,projectedWidth,resolve:isWarp?resolve.y:resolve.x}
  }
  return {surface,id,relative,spot,intersection,gapWidthMM,gapOffset,edgeDistanceMM,edgeAxis,openFraction,meanFraction,
    rawOpen:thread.rawOpen,coverage:vec2(coverU,coverV),crossMass,order,warpWeight,
    weftWeight:warpWeight.oneMinus(),otherWeight,thicknessMM,compression:squash,density,footprint,
    mmPerPixel,resolve,both,projected,side,warp:family(true),weft:family(false)}
}

// Unitless pixel-area estimates. Keep the two directions separate to
// avoid reviving the unresolved family on an oblique strip of cloth.
export function yarnCoordinates(p){
  const id=p.map(x=>Math.floor(x+.5))
  const gapOffset=p.map((x,i)=>(x-Math.floor(x)-.5)*pitch[i])
  return {id,gapOffset,warpId:id[1]*2,weftId:id[0]*2+1}
}
