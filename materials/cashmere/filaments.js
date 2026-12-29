import * as T from 'three/webgpu'
import {attribute,cameraProjectionMatrix,materialColor,positionView,screenSize,vec3,
  dot,float,select,smoothstep,texture,transformNormalToView} from 'three/tsl'
import { yarnDye } from './yarn.js'
import { key } from './studio.js'
import { freeFibreTint, lineOpacity, lineRadiance } from './optics/fuzz-lines.js'
import {asNode,sun,studioPosition,skylightRGB} from './aperture.js'
import {softbox} from './optics/atelier.js'

// The loose fibres extend beyond the surface. Let the same aperture and
// moving blockers illuminate their actual positions, including free tips.
export function downLight(mesh,dye,freeTint) {
  const window=mesh.material.userData.backWindow
  return window?.inAir
    ? (freeTint??dye.max(.014).pow(.471)).mul(window.atelier?vec3(1):skylightRGB()).mul(window.inAir(studioPosition()))
    : vec3(0)
}

export function softIncident(mesh,level){
  if(!mesh.material.userData.backWindow?.atelier)return level
  return softbox(studioPosition()).mul(.85).add(vec3(.28,.229,.19)).mul(level)
}

// How much of a pixel is covered by a yarn at this distance? Widths are
// in model units. The rasterised line itself stays one device pixel wide.
export function projectedWidth(width){
  return screenSize.y.mul(cameraProjectionMatrix.element(1).y).mul(width/2)
    .div(positionView.z.negate().max(.1))
}

export function attachFringe(mesh,geo,stream,lamps) {
  const material=new T.LineBasicNodeMaterial({vertexColors:true,transparent:true,depthWrite:false})
  // These loose bundles contain many filaments. Follow the light at
  // their roots and let each taper disappear in a wider view.
  const light=attribute('tuftLight','float')
  if(lamps){
    // A cylindrical bundle sees less of a softbox as its axis turns
    // towards that light. The reverse lobe sees the same flagged window.
    const tangent=transformNormalToView(attribute('fringeAxis','vec3')).normalize()
    const along=dot(tangent,lamps.axis)
    const projected=along.mul(along).oneMinus().max(0).sqrt()
    const incident=lamps.key.mul(projected).mul(.86).add(lamps.fill.mul(.14))
    material.colorNode=materialColor.rgb.mul(softIncident(mesh,light)).mul(.53).mul(incident)
      .add(downLight(mesh,materialColor.rgb).mul(.88).mul(lamps.rim))
  }else{
    material.colorNode=materialColor.rgb.mul(softIncident(mesh,light)).mul(.53)
      .add(downLight(mesh,materialColor.rgb).mul(.88))
  }
  material.opacityNode=projectedWidth(.0019).min(1)
  stream?.apply(material)
  const strands=new T.LineSegments(geo,material)
  strands.frustumCulled=false
  mesh.add(strands)
  mesh.material.userData.underlayer?.includeFringe?.(geo,stream)
  return strands
}

export function attachNap(mesh,geo,motif,surface,coverage,coord,direction,optics,short=false,metric=null) {
  const material=new T.LineBasicNodeMaterial({transparent:true,depthWrite:false})
  const mask=coverage??attribute('napCoverage','vec2')
  const normal=transformNormalToView(surface.xyz).normalize()
  const facing=dot(normal,positionView.normalize()).abs()
  const grazing=smoothstep(.04,.69,facing).oneMinus()
  // Hardware lines occupy one sample in width. Reduce their coverage by
  // the projected diameter instead of drawing pale, full-pixel scratches.
  // Approximately 15 micrometres for a 2.14 m long model.
  const diameter=metric?projectedWidth(.000015).mul(metric.scale):projectedWidth(.000060)
  const threads=motif ? texture(motif,coord??attribute('napUV','vec2')).rgb : null
  const {dye,dense}=yarnDye(materialColor.rgb,threads,.85)
  if(direction){
    // The axial scattering follows the *bent* fibre. The skin normal
    // only describes sheltering, and is not a proxy for its tangent.
    const light=()=>softIncident(mesh,surface.w)
    const rear=()=>downLight(mesh,dye,freeFibreTint(materialColor.rgb,threads,dense))
    material.colorNode=lineRadiance({axis:transformNormalToView(direction.xyz),
      view:positionView.negate().normalize(),key:metric?.lamps.axis??asNode(key),sun:asNode(sun),
      incident:optics.black?float(0):metric?light().mul(metric.lamps.key):light(),
      rear:optics.black?vec3(0):metric?rear().mul(metric.lamps.rim):rear(),
      pressure:direction.w.saturate(),dye,width:mask.y.abs(),grazing})
    material.opacityNode=lineOpacity(diameter,mask,!!coord&&!short)
  }else{
    // Negative width marks the shorter population nestled against a roll.
    // Its statistics are already in the coat lobe below resolving distance.
    const fine=mask.y.lessThan(0),width=mask.y.abs()
    const resolve=select(fine,smoothstep(.045,.185,diameter),1)
    const exposed=grazing.mul(1.06).add(smoothstep(.77,1.8,width)).add(.09)
    const rim=downLight(mesh,dye).mul(exposed)
    const energy=dot(rim,vec3(.213,.715,.072))
    // A long exposed tip can catch the whole source. Roll off the lobe
    // before alpha compositing so that overlapping hairs keep their dye.
    const shine=rim.mul(1.78).div(energy.mul(.87).add(1))
    material.colorNode=dye.pow(.84).mul(surface.w.mul(.66).add(.069).add(grazing.mul(.11)))
      .add(shine)
    material.opacityNode=diameter.mul(grazing.mul(1.42).add(width)).mul(mask.x)
      .min(select(fine,.185,.28)).mul(resolve)
    if(coord){
      const turn=smoothstep(.082,.235,diameter)
      material.opacityNode=material.opacityNode.mul(turn).mul(.32)
    }
  }
  if(optics?.debug||optics?.black&&!direction||optics?.fuzz&&['statistical','none'].includes(optics.representation))
    material.visible=false
  const hairs=new T.LineSegments(geo,material)
  hairs.frustumCulled=false
  mesh.add(hairs)
  return material
}
