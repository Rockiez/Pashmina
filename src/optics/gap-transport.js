import { cameraProjectionMatrix, dot, float, mix, positionView, screenUV, smoothstep,
  texture, vec2, vec3 } from 'three/tsl'
import { diffractionKernel, diffractedWindow } from './diffraction-kernel.js'

// Angular displacement on the actual second sheet. The alpha channel of
// the peel encodes distance to the first sheet as z/(z+.42). A clear wall
// has alpha one. Depth checks reject other folds and avoid sampling a
// foreground surface. Outside the field, reuse the local environment.
function throughFold(layer,kernel,axis,n,wo){
  const centre=layer.tight
  const z=centre.a.mul(.42).div(centre.a.oneMinus().max(.001)).min(12)
  const d=positionView.z.negate().max(.1)
  const scale=z.div(z.add(d))
  const projection=vec2(cameraProjectionMatrix.element(0).x,cameraProjectionMatrix.element(1).y.negate()).mul(.5)
  const shift=(a,coord)=>{
    const slope=coord.div(wo.y.abs().max(.15))
    const t=a.sub(n.mul(slope)).normalize()
    return t.xy.add(positionView.xy.mul(t.z.div(d))).mul(scale).mul(projection)
  }
  const du=shift(axis.warp,wo.x).mul(kernel.offset.x)
  const dv=shift(axis.weft,wo.z).mul(kernel.offset.y)
  const tex=texture(layer.raw)
  const weights=kernel.weights
  let signal=layer.image.mul(weights.x),mass=weights.x
  for(const [delta,w] of [[du,weights.y],[dv,weights.z]])for(const dir of [-1,1]){
    const at=screenUV.add(delta.mul(dir))
    const px=tex.sample(at.saturate()).level(0)
    const outside=at.sub(at.saturate()).abs()
    const border=smoothstep(0,.001,outside.x.add(outside.y))
    const error=px.a.sub(centre.a).abs()
    const good=smoothstep(.025,.116,error).oneMinus()
    const p=mix(good,float(1),border).mul(w)
    const sample=mix(px.rgb,layer.image,border)
    signal=signal.add(sample.mul(p))
    mass=mass.add(p)
  }
  return signal.div(mass)
}
export function gapRadiance({frame,v,n,r,layer,window,mist,missed,optics}){
  const axis=frame.surface
  const local=d=>vec3(dot(axis.warp,d),dot(n,d),dot(axis.weft,d))
  const wo=local(v),wi=local(r)
  const kernel=optics.diffraction?diffractionKernel({
    gapWidthMM:frame.gapWidthMM,edgeDistanceMM:frame.edgeDistanceMM,offsetMM:frame.gapOffset,
    mode:optics.kernel,wo,edgeAxis:frame.edgeAxis,missed,resolve:frame.both}):null
  const background=kernel?throughFold(layer,kernel,axis,n,wo):layer.image
  // The painted studio wall contains no explicit light source. The
  // collimated component is tested against the two light-side blockers
  // once. Escape applies only to ambient return from beyond the peel.
  const windowWeight=diffractedWindow({kernel,wi,wo,sourceRad:.16})
  const wall=layer.tight.a.oneMinus().saturate()
  const fill=mist.mul(layer.escape).mul(wall)
  return background.add(window.mul(windowWeight)).add(fill)
}
