import { BufferAttribute, Color, Quaternion, Vector3 } from 'three/webgpu'
import { positionGeometry, uniform, vec3 } from 'three/tsl'
import { createFringeCurves } from '../../engine/fringe.js'
import { createPile } from '../../engine/pile.js'
import { opticalSettings, chooseOptics, rendererLimits } from './optics/config.js'
import { wovenFinish } from './finish.js'
import { yarnFields } from './fields.js'
import { cutBinding } from './cut-binding.js'
import { attachFringe, downLight } from './filaments.js'
import { key, sun } from './studio.js'
import { MM } from './dimensions.js'
import { ENDS, PICKS, THICKNESS } from './loft.js'

// An optical material for any sampled surface. Keep the calibration in mm
// and all live Three objects per mount. A descriptor can be reused safely.
export function cashmere({color=0xffffff,compact=false,binding=true}={}) {
  return Object.freeze({
    family:'cashmere',color,weft:color,angle:0,weave:'twill',fuzz:.91,
    thicknessMM:THICKNESS,pitchMM:Object.freeze([1/PICKS,1/ENDS]),
    shell:true,compact,binding,createFinish
  })
}

function createFinish({surface,spec,settings,renderer,closed}) {
  const mobile=spec.compact
  const request={...opticalSettings(),pileTips:false}
  const optics=chooseOptics(request,rendererLimits(renderer))
  const tint=uniform(new Color(spec.color))
  const lamps={axis:uniform(key.clone()),key:uniform(1),rim:uniform(1),fill:uniform(1)}
  const finish=wovenFinish(tint,null,null,{
    mobile,optics,shell:closed,metric:true,lamps,viewLayers:settings.viewLayers
  })
  const {material}=finish
  const air=material.userData.pileAir
  const origin=uniform(new Vector3()),diameter=uniform(.000055)
  const studioUnits=uniform(1)
  const stream={apply(m){m.positionNode=positionGeometry.sub(origin)}}
  // The aperture is ten studio units wide. Scale oversize cuts to fit the
  // photographed space. Rest grain, thickness and picking remain in mm/m.
  const studioScale=radius=>Math.min(1000/MM,4.3/Math.max(radius,surface.restBounds.radius))
  const inverse=new Quaternion(),towards=new Vector3(),away=new Vector3()
  const tipKey=uniform(towards),tipRim=uniform(away)
  let fields,cloth,returning
  stream.apply(material)
  function bind(base,skin,coat) {
    cloth=base
    cloth.userData.stream=stream
    const visible=coat?.mesh??cloth
    visible.frustumCulled=false
    fields=yarnFields(surface,skin)
    if(skin&&spec.binding)returning=cutBinding(cloth,surface,skin,{
      origin,lamps,scale:studioUnits,segments:skin.segments,color:spec.color,
      optics,clock:air?.clock,flow:{velocity:()=>vec3(0)}
    })
    // Imported cloth has its own motion, so never subtract velocities of
    // another actor from this groom. A procedural current stirs the tips.
    air?.flow.advance(0,null,0)
  }
  function setup(r,scene,camera,cloth,frame) {
    camera.far=128
    const stages=finish.optics(r,scene,camera,cloth)
    const expose=stages.prepare
    stages.prepare=lens=>{
      const {focus,distance,bounds}=frame()
      // Use the stable framing bound until a motion change or explicit fit.
      // Rebuilding trim at a different animation time must not move the lamp.
      const scale=studioScale(bounds.radius)
      origin.value.copy(bounds.center)
      cloth.scale.setScalar(scale)
      diameter.value=.000055*scale
      studioUnits.value=scale
      // Move the subject for a stationary studio camera. This is the
      // same projection as the picking camera in metre space, including
      // an off-centre tracked point on the rolled seam.
      inverse.copy(camera.quaternion)
      fields.irradiance(lamps.axis.value,sun,inverse)
      returning?.update(camera,r.domElement.height)
      cloth.quaternion.copy(inverse).invert()
      cloth.position.subVectors(origin.value,focus).applyQuaternion(cloth.quaternion).multiplyScalar(scale)
      camera.quaternion.identity()
      camera.position.set(0,0,distance*scale)
      camera.near=Math.max(.00001,camera.near*scale)
      camera.far=128
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      towards.copy(lamps.axis.value).applyQuaternion(inverse)
      away.copy(sun).applyQuaternion(inverse)
      const phase=2*Math.PI*surface.time/(surface.motion?.duration??15)
      air?.clock.value.set(phase,1+.12*Math.sin(phase*3),.34*Math.cos(phase*3),1)
      lens.focus=distance*scale
      lens.aperture=.46
      lens.screenHeight=r.domElement.clientHeight||r.domElement.height
      lens.magnification=Math.min(4,camera.zoom)
      lens.portrait=Math.min(1,Math.max(0,(1.12-camera.aspect)*1.6))
      lens.near=Math.min(1,.45+.08*camera.zoom)
      expose(lens)
    }
    return stages
  }
  function fringe(mesh,surface,settings,skin) {
    const curves=createFringeCurves(surface,settings,skin)
    const geo=curves.geometry,profile=geo.attributes.fringeProfile
    const colors=new BufferAttribute(new Float32Array(4*profile.count),4)
    const level=new BufferAttribute(new Float32Array(profile.count),1)
    for(let i=0;i<profile.count;i++){
      const t=profile.getX(i), shade=profile.getY(i)*(.78+.32*t)
      colors.setXYZW(i,shade,shade*.958,shade*.884,profile.getZ(i)*.69*(1-t*t*t))
      level.setX(i,.74)
    }
    geo.setAttribute('color',colors)
    geo.setAttribute('tuftLight',level)
    const lines=attachFringe(mesh,geo,stream,lamps)
    lines.visible=curves.count>0
    return {lines,count:curves.count,set:p=>lines.material.color.set(p.color),
      update:curves.update,dispose(){curves.dispose();lines.material.dispose()}}
  }
  return {
    material,spec,bind,fringe,optics:setup,
    stats:{optics:optics.variant,blockers:2,viewLayers:settings.viewLayers!==false},
    lens:(camera,cloth)=>({camera,cloth,flight:0,detail:0,study:0}),
    illuminate:()=>fields.shape(),
    setLight(light) {
      lamps.axis.value.copy(light.key)
      lamps.key.value=light.keyPower/1.32
      lamps.fill.value=light.fill/.22
      // The physical opening is fixed in studio space. Project the
      // requested fill direction onto the normal of that opening.
      lamps.rim.value=light.rimPower/1.56*Math.max(0,sun.dot(light.rim))
    },
    pile:(surface,skin)=>createPile(surface,
      {axis:tipKey,power:lamps.key,fibreVisibility:()=>1},
      {axis:tipRim,power:lamps.rim,fibreVisibility:()=>1},lamps.fill.mul(.18),skin,
      {origin,width:diameter,scatter:(direct,tint)=>direct.mul(.55).add(downLight(cloth,tint).mul(.85).mul(lamps.rim))}),
    get visibleTurns(){return returning?.count??0},
    dispose(){returning?.dispose();material.dispose()}
  }
}
