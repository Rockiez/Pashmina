import { DoubleSide, FrontSide, MeshBasicNodeMaterial } from 'three/webgpu'
import {
  attribute, dot, float, frontFacing, fwidth, mix, normalLocal, normalViewGeometry,
  positionView, select, smoothstep, TBNViewMatrix,
  texture, transformNormalToView, uv, varying, vec2, vec3
} from 'three/tsl'
import { cashmereTile, yarnStructure, shawlMap, FIBRE_SPAN, NAP_SPAN, DRIFT, MEAN_COVERAGE, SLOPE_VARIANCE } from './cashmere.js'
import { loftMap, MM, THICKNESS } from './loft.js'
import { createYarnRelief } from './yarn-relief.js'
import { exchange, felt } from './fibre-transport.js'
import { pileTransport } from './pile.js'
import { fleece, sheenTable } from './sheen.js'
import { backWindow } from './shadow.js'
import { sun as rim, studioPosition, skylightRGB } from './aperture.js'
import { yarnDye } from './yarn.js'
import { behindYarns } from '../../engine/optics/view-depth.js'
import { LENGTH, WIDTH } from './dimensions.js'

import { key } from './studio.js'
import { atelierLight } from './optics/atelier.js'
import { yarnFrame } from './optics/yarn-frame.js'
import { prepareAtlas } from './optics/optical-atlas.js'
import { textileSlab,textilePorts,crossMean,gapSurvival } from './optics/textile-slab.js'
import { textileResponse } from './optics/textile-response.js'
import { fuzzPixelMM } from './optics/fuzz-share.js'
import { spunWithGroom,raisedNap } from './optics/raised-nap.js'
import { pileAir } from './optics/tuft-motion.js'
import { creasedVariation } from './optics/crease-relief.js'
import { opticalDebug } from './optics/debug.js'
export { illuminate } from './studio.js'

// The art stores thread fractions. The remaining area shows the ground.
// Keep madder, walnut and ochre distinct, even on the indigo colourway.
function jacquard(tint, motif, variation, fibre, st, face) {
  if(!motif)return yarnDye(tint)
  // Break the outline only at the scale of a thread. Larger meanders
  // belong to the artwork, so it doesn't slide as individual plies turn.
  const offset = variation.rg.mul(.0011).add(fibre.rg.sub(.5).mul(.0019))
  const channels = texture(motif, st.add(offset.div(vec2(LENGTH,WIDTH)))).rgb
  const amount = mix(float(.77),float(.91),face).mul(fibre.b.sub(.5).mul(.18).add(.96))
  return {...yarnDye(tint,channels,amount),amount}
}

// A rounded binding can be thinner than a pixel. Its centre may be
// outside the current triangle even with MSAA. Evaluate both the curved
// normal and the front/back fraction inside covered samples. Leave UVs
// at pixel centres so texture footprints stay coherent across the quad.
const covered=(value,name)=>varying(value,name).setInterpolation('perspective','centroid')

// Broad daylight falls across the shawl as it curls. Evaluate it in the
// space of the drape, before the lens offsets the subject in the frame.
// No clock or animated colour parameter is used anywhere in the lights.
function windows(atelier,centroid){
  const at=studioPosition()
  const geometry=centroid?covered(transformNormalToView(normalLocal),'vStableNormal').normalize():normalViewGeometry
  const n=geometry.mul(select(frontFacing,float(1),float(-1)))
  if(atelier)return atelierLight(at,n)
  const opening=smoothstep(-1.24,1.16,dot(at,vec3(-.74,.60,.26))).mul(.69).add(.31)
  // A feathered strip across the key. Its axis is perpendicular to the
  // incoming rays so the moving ridges pass through a fixed pool of light.
  const height=dot(at,vec3(.60,.78,0)).sub(2.47)
  const ribbon=height.mul(height).mul(-1.07).exp()
  const sky=skylightRGB()
  // Light returned from the rear sweep reaches the trailing cloth as
  // it unfurls away from the lens, well below the direct opening.
  const returnLight=smoothstep(-1.39,.57,at.z).oneMinus()
    .mul(smoothstep(-1.21,.32,at.x))
  const cool=mix(vec3(.397,.405,.442),vec3(.708,.688,.657),ribbon)
    .add(vec3(1.022,.904,.8).mul(returnLight)).mul(opening)
  const depth=smoothstep(-2.16,1.75,at.z)
  const bounce=mix(vec3(.082,.057,.054),vec3(.061,.067,.079),n.y.mul(.5).add(.5))
  return {sky,cool,n,ambient:bounce.mul(depth.mul(.48).add(.66))}
}

const wrapped=x=>x.mul(x).add(.015).sqrt().add(x).mul(.5)
const square=x=>x.mul(x)

// A warp fibre scatters most strongly when the incoming and outgoing
// directions have opposite axial components. Integrate two families of
// cylinders, widening the distribution as a pixel covers more yarns.
function yarnScatter(l,v,t,b,warp,rough) {
  const h=l.add(v)
  const axis=a=>square(dot(a,h))
  const u=axis(t),w=axis(b)
  const exponent=rough.mul(-7.6).add(10.8)
  const width=exponent.sqrt().mul(.335)
  const around=dot(h,h).mul(-.53).exp()
  const along=mix(w.mul(exponent).negate().exp(),u.mul(exponent).negate().exp(),warp)
  const spec=mix(square(dot(b,h.normalize())).oneMinus().saturate().pow(exponent),
    square(dot(t,h.normalize())).oneMinus().saturate().pow(exponent),warp)
  return { back:around.mul(along).mul(width), front:spec.mul(width) }
}

// A thin layer of down over interlaced threads. The optical distance
// increases on oblique paths, both entering and leaving the cloth.
// Bound the path by the finite width of the yarn and the area of the lamp.
function path(cosine) {
  return square(cosine).mul(.88).add(.12).sqrt().reciprocal()
}

function throughLight(light,incidence,exitPath,density,scatter,absorption){
  const entry=wrapped(incidence.negate())
  const distance=path(entry).mul(.40).add(exitPath.mul(.60))
  const diffuse=absorption.mul(density).mul(distance).negate().exp()
  return light.mul(entry).mul(diffuse).mul(scatter.mul(.62).add(.84))
}

// Short-range colour exchange in material space. Front and back illumination
// have already diffused independently in WASM. Sample along the same yarns
// within a mesh cell to tint the slab's diffuse response. The direct
// dye, bump, silhouette and shadow boundaries never pass through this blur.
function nearbyDye(motif,st,lean,tint,dye,density,warp,amount){
  if(!motif)return dye
  const radius=float(.87/MM).div(density.clamp(.64,1.72))
  const axis=vec2(1,lean).normalize()
  const unit=radius.div(vec2(LENGTH,WIDTH))
  const du=axis.mul(unit),dv=vec2(axis.y.negate(),axis.x).mul(unit).mul(.5)
  const map=texture(motif)
  function pair(offset){
    return map.sample(st.add(offset)).rgb.add(map.sample(st.sub(offset)).rgb).mul(.5)
  }
  const tintAt=yarnDye(tint,mix(pair(dv),pair(du),warp.mul(.38).add(.47)),amount).dye
  return mix(dye,tintAt,.44)
}

export function createWeave(tint, trace, motif, options={}) {
  const optics=options.optics
  const image=options.image??((_,generate)=>generate())
  const calibrated=!!optics?.active
  if(calibrated)prepareAtlas(optics)
  const regular=calibrated&&!optics.geometry
  const material=new MeshBasicNodeMaterial({side:options.shell?FrontSide:DoubleSide})
  material.userData.optics=optics
  const creases=options.shell&&calibrated&&!regular?creasedVariation(null,optics.softCreases===false,optics.sparseFolds,image):null
  material.userData.creaseRelief=!!creases
  const pileEnabled=!!(optics?.surfacePile&&optics.geometry&&options.surfacePile!==false&&
    (optics.representation==='both'||optics.representation==='statistical'))
  const air=pileEnabled&&optics.tuftWind?pileAir():null
  if(air)material.userData.pileAir=air
  const tile=image('spun',()=>pileEnabled?spunWithGroom(cashmereTile()):cashmereTile(),pileEnabled)
  const sampleTile=at=>pileEnabled?texture(tile,at).depth(0):texture(tile,at)
  const variation=creases?.map??shawlMap(),table=image('sheen',sheenTable)
  const clothLoft=image('loft',inputs=>loftMap(motif,options.mobile,inputs))
  const bundles=image('structure',inputs=>yarnStructure(options.mobile,clothLoft,inputs?.previous))
  const st=uv(),rest=options.metric?attribute('grain','vec2').div(MM):st.mul(vec2(LENGTH,WIDTH))
  const patch=(creases?creases.patch(st):texture(variation,st)).sub(.5),drift=patch.rg.mul(DRIFT)
  // The sidewall turns continuously, sharing the two sets of incident
  // flux at its midpoint. Switching abruptly there leaves a bright seam.
  const winding=select(frontFacing,float(1),float(-1))
  const centroid=options.shell&&optics?.centroid!==false
  const fraction=options.shell?attribute('skinSide','float'):winding
  const skin=centroid?covered(fraction,'vStableSide'):fraction
  // Keep the core's >1 winding sentinel and the underside guard, also
  // for centre-sampled references and single-sample depth passes.
  const side=options.shell?select(skin.greaterThan(1),winding,skin.max(-1)):winding
  const face=side.mul(.5).add(.5)
  material.userData.loft=clothLoft
  material.userData.tile=tile
  material.userData.post=options.post
  const comb=texture(clothLoft,st)
  const thickness=comb.r.mul(1.5).add(.25)
  const lay=comb.g.sub(.5).mul(2.16),lock=comb.b.sub(.5),decal=comb.a.sub(.5)
  const light=windows(optics?.atelier,centroid),n=light.n
  const sky=options.lamps?light.sky.mul(options.lamps.rim):light.sky
  const cool=options.lamps?light.cool.mul(options.lamps.key):light.cool
  const ambient=options.lamps?light.ambient.mul(options.lamps.fill):light.ambient
  const v=positionView.negate().normalize()
  const nv=dot(n,v).abs().saturate()
  const k=options.lamps?.axis??vec3(key.x,key.y,key.z),r=vec3(rim.x,rim.y,rim.z)
  const thread=createYarnRelief({rest,patch,side,n,v,k,r,thickness,tint,pom:options.pom!==false,optics,image})
  const spun=rest.add(drift).div(FIBRE_SPAN)
  const napUV=rest.mul(vec2(1,-1)).add(drift.yx).div(NAP_SPAN).add(vec2(.27,.13))
  // POM displaces the whole lock. The footprint precedes the intersection
  // so that the mip level cannot flicker at boundaries between two crowns.
  const fibre=sampleTile(spun.add(thread.offset.div(FIBRE_SPAN))).grad(spun.dFdx(),spun.dFdy())
  const nap=sampleTile(napUV.add(thread.offset.mul(vec2(1,-1)).div(NAP_SPAN))).grad(napUV.dFdx(),napUV.dFdy())
  // Resolve the finest down on the surface at macro distance. One
  // transverse texel is 8–10 µm, about half a fibre. The sheath follows
  // the height hit while its footprint stays in rest space. Shear the
  // two directions independently of each other and the yarn atlas.
  const microWarp=p=>vec2(p.x.add(p.y.mul(.21)),p.y.sub(p.x.mul(.09))).div(vec2(.034,.067))
  const microWeft=p=>vec2(p.y.sub(p.x.mul(.27)),p.x.add(p.y.mul(.116))).div(vec2(.043,.091))
  const band=(axis,d,offset)=>{
    const guide=axis(d),hit=axis(thread.offset.add(offset))
    return sampleTile(guide.add(hit)).grad(guide.dFdx(),guide.dFdy())
  }
  const fineLay=band(microWarp,rest.add(drift.mul(.49)),nap.rg.sub(.5).mul(.00041))
  const fineCross=band(microWeft,rest.add(drift.yx.mul(.72)),fibre.rg.sub(.5).mul(.00053))
  const pore=fwidth(rest)
  const resolved=options.micro===false?float(0):smoothstep(.000089,.00032,pore.x.min(pore.y)).oneMinus()
  const napSlope=fineLay.rg.sub(.5).mul(.36).add(fineCross.gr.sub(.5).mul(.258)).mul(resolved)
  const whiskers=fineLay.a.sub(MEAN_COVERAGE).mul(.41).add(fineCross.a.sub(MEAN_COVERAGE).mul(.30)).mul(resolved)
  const microTone=fineLay.b.sub(.5).mul(.37).add(fineCross.b.sub(.5).mul(.28)).mul(resolved)
  const {dye,dense,amount,mask}=jacquard(tint,motif,patch,fibre,st,face)
  const horizon=attribute('horizon','vec2'),studio=attribute('studio','vec4')
  const ao=mix(horizon.y,horizon.x,face).saturate()
  const reverse=mix(horizon.x,horizon.y,face).saturate()
  const flux=mix(studio.wz,studio.zw,face)

  // The slope of the yarn bundles comes from the height map, separately
  // from the prepared normal map for finer plies. Sample with the same
  // pixel footprint at all five positions, including on stretched folds.
  const pixel=fwidth(rest)
  const footprint=smoothstep(.00083,.0071,pixel.x.max(pixel.y))
  const yarns=texture(bundles,st)
  const du=1/bundles.image.width,dv=1/bundles.image.height
  const heightAt=(u,v)=>yarns.sample(st.add(vec2(u,v))).r
  const right=heightAt(du,0),left=heightAt(-du,0),up=heightAt(0,dv),bottom=heightAt(0,-dv)
  const gradient=vec2(left.sub(right),bottom.sub(up))
  const heightSlope=gradient.mul(.000438/(2*du*LENGTH))
  const yarnRoughness=yarns.b.sub(dot(gradient,gradient).mul(SLOPE_VARIANCE)).max(.04).sqrt()
  const valley=left.add(right).add(up).add(bottom).mul(.25).sub(yarns.r).max(0)
  const cavity=valley.mul(-.166).exp().mul(thread.cavity)
  const loft=yarns.r.sub(.5),packing=yarns.a.sub(.5)
  const warp=yarns.g.sub(.5).mul(side).mul(.38).add(.5).add(patch.a.mul(.12))
    .add(thread.over.mul(.24)).sub(dense.mul(.118)).clamp(.08,.92)
  const cuts=options.metric&&options.shell?attribute('edgeMM','vec4'):null
  const edge=options.metric
    ? cuts?cuts.x.min(cuts.y).min(cuts.z.min(cuts.w)).div(MM):float(1)
    : st.y.min(st.y.oneMinus()).mul(WIDTH)
  const turn=edge.add(nap.r.sub(.5).mul(.0011)).div(.006).saturate()
  const roll=turn.mul(turn.oneMinus()).mul(4).mul(smoothstep(.002,.01,fwidth(edge)).oneMinus())
  const fuzzBase=fibre.rg.sub(.5).mul(.79).add(nap.rg.sub(.5).mul(vec2(.49,-.49))).add(napSlope)
  // Rotate the weft's +V by the same signed angle as its loose
  // three-dimensional roots. The UV frame follows both skins, even
  // where the visible face is wound backwards relative to the warp.
  const cs=lay.cos(),sn=lay.sin()
  const tilt=vec2(fuzzBase.x.mul(cs).sub(fuzzBase.y.mul(sn)),fuzzBase.y.mul(cs).add(fuzzBase.x.mul(sn)))
  // One switch per source of slope for the split-view study. The
  // height ray and the yarn shading normal can be inspected separately.
  const bundleSlope=options.heightBump===false?vec2(0):heightSlope
  const napTilt=options.normalMap===false?vec2(0):tilt
  const yarnTilt=options.yarnNormal===false?vec2(0):thread.tilt
  let fuzz=napTilt.mul(lock.mul(.65).add(1)).add(bundleSlope).add(yarnTilt)
  let compression=float(0),contact=float(0),stroke=vec2(0)
  if(trace){
    const field=texture(trace.texture,st)
    const lean=mix(field.ba,field.rg,face)
    stroke=lean
    compression=dot(lean,lean)
    contact=attribute('contact','float').mul(side).div(.012).clamp(-1,.45)
    const lift=nap.a.mul(.037).add(nap.b.mul(.042)).add(.049)
    fuzz=fuzz.mul(compression.mul(-.29).add(1)).add(lean.mul(lift))
  }
  const dx=positionView.dFdx(),dy=positionView.dFdy()
  const r1=dy.cross(n),r2=n.cross(dx),det=dot(dx,r1)
  const relief=dense.mul(.00029).add(roll.mul(.00049)).add(thickness.sub(1).mul(THICKNESS/MM*.50))
  const slope=r1.mul(relief.dFdx()).add(r2.mul(relief.dFdy()))
    .mul(det.sign().div(det.abs().max(6e-8)))
  const normal=TBNViewMatrix.mul(vec3(fuzz.mul(vec2(LENGTH/WIDTH,1)),1))
    .sub(slope.clamp(-.18,.18)).normalize()
  const lean=lay.mul(.225)
  const t=TBNViewMatrix.mul(vec3(LENGTH/WIDTH,lean,0)).normalize()
  const b=n.cross(t).normalize()
  // Width varies over the actual yarns, with a broader response when
  // unresolved slopes are averaged. Inlay and combed areas lie flatter.
  const rough=yarnRoughness.add(lock.mul(.109)).add(nap.a.sub(MEAN_COVERAGE).mul(.053))
    .add(footprint.mul(.033)).sub(compression.mul(.079)).sub(dense.mul(.042)).clamp(.51,.91)
  const kd=dot(normal,k),rd=dot(normal,r)
  const keyYarn=yarnScatter(k,v,t,b,warp,rough),rimYarn=yarnScatter(r,v,t,b,warp,rough)
  const veil=nap.a.sub(MEAN_COVERAGE).mul(.067).add(fibre.a.sub(MEAN_COVERAGE).mul(.093)).add(whiskers.mul(.054))
  const weave=fibre.b.sub(.5).mul(.64).add(nap.b.sub(.5).mul(.45)).add(microTone)
  const down=nap.a.sub(MEAN_COVERAGE).mul(.058).add(fibre.a.sub(MEAN_COVERAGE).mul(.095)).add(whiskers.mul(.085))
  const tonal=dot(dye,vec3(.213,.715,.072))
  const contrast=tonal.mul(.92).add(.12).pow(-.25)
  // Let transmitted and reflected light reveal the texture. Only a
  // small residual variation is present in the dyed yarn itself.
  const fine=thread.ridge.mul(.042).add(thread.over.mul(.032))
  const grain=weave.mul(.88).add(down.mul(1.55)).add(loft.mul(.146)).add(fine)
    .mul(contrast).add(patch.b.mul(.028)).add(decal.mul(.033)).clamp(-.206,.206)
  const density=thickness.add(dense.mul(.393)).add(veil.mul(.55))
    .add(weave.mul(.22)).add(packing.mul(.152)).add(roll.mul(.123)).add(compression.mul(.068))
    .add(fine.mul(.83)).clamp(.56,2.35)
  // High-twist coloured wefts interrupt the pale, loosely spun ground.
  // Attenuate direct light along that longer path while leaving ambient
  // fill in the body of a shaded fold.
  const inlay=dense.mul(smoothstep(.21,.85,tint.g))
  const litYarn=inlay.mul(-.58).exp()
  // Light and depth see one entry face per physical layer. Their ray
  // through the pile is independent of the camera's sub-yarn parallax.
  const baseFibre=sampleTile(spun)
  const sheet=jacquard(tint,motif,patch,baseFibre,st,face)
  const sheetTurn=edge.add(baseFibre.r.sub(.5).mul(.0011)).div(.006).saturate()
  const sheetRoll=sheetTurn.mul(sheetTurn.oneMinus()).mul(4).mul(smoothstep(.002,.01,fwidth(edge)).oneMinus())
  const sheetMass=thickness.add(sheet.dense.mul(.393)).add(packing.mul(.152))
    .add(baseFibre.b.sub(.5).mul(.146)).add(sheetRoll.mul(.123)).add(compression.mul(.068)).clamp(.56,2.35)
  const pressure=trace?attribute('contact','float'):float(0)
  const mass=regular?float(1):packing.mul(.152).add(baseFibre.b.sub(.5).mul(.146))
    .add(sheetRoll.mul(.123)).add(1).clamp(.74,1.40)
  // The two light passes and the camera peel operate in rest coordinates.
  // No parallax or view-dependent detail enters their extinction.
  const slab={tint,ratio:thickness,side,optics,contact:pressure}
  const filtered=calibrated?textileSlab({...slab,mask:sheet.mask,dense:sheet.dense,packing:mass}):null
  const throughSheet=calibrated?textilePorts(filtered,{optics,cross:float(crossMean),resolved:float(0),
    open:float(thread.meanOpen).mul(gapSurvival(filtered)).mul(smoothstep(.05,.66,side.abs())).mul(filtered.squeeze.mul(-.24).add(1))}):null
  const window=backWindow(rim,sheet.dye,sheetMass,options.mobile,options.post,
    throughSheet?mu=>throughSheet.direction(mu).total:null,optics?.atelier,image)
  material.userData.tint=tint
  material.userData.backWindow=window
  const keyLight=cool.mul(studio.x).mul(dot(sheet.dye,vec3(.213,.715,.072)).mul(-.172).add(1.325))
  const broad=options.shadows===false?vec3(1):window.visibility(studio.y)
  const visibility=options.shadows===false?vec3(1):window.beam(studio.y)
  const lamp=window.stop.profile(studioPosition())
  const beam=lamp.incident
  const sunLight=sky.mul(visibility).mul(beam)
  const skylight=(optics?.atelier?vec3(.049,.054,.071):vec3(.067,.081,.101)).mul(broad)
  const rearLight=skylight.add(sunLight.mul(.96))
  const exitPath=path(nv.mul(.86).add(.14))
  const keyFront=keyLight.mul(wrapped(kd)).mul(thread.keyVisibility)
  const backFront=rearLight.mul(wrapped(rd)).mul(thread.rimVisibility)
  const direct=keyFront.add(backFront)
  // Local reflection still receives some diffuse skylight when the
  // window is blocked. The concentrated beam never enters this term.
  const local=ambient.mul(ao.pow(1.74))
  const faceLight=direct.mul(litYarn).mul(.835).add(vec3(flux.x).mul(.104))
  // Depth at each point along the view ray attenuates the forward lobe.
  // Preserve the hue of the next fold, even when it is a different yarn.
  const absorption=dye.max(.009).log().mul(-.49).add(1.09)
  const reverseLight=keyLight.mul(wrapped(dot(n,k))).add(rearLight.mul(wrapped(dot(n,r))))
  const rearPort=throughSheet?.direction(nv)
  const off=optics?.black||optics?.blackCloth
  const ambientReturn=optics?.atelier?vec3(.057,.052,.048).mul(flux.x):flux.x.mul(.104)
  const rearFacing=off?vec3(0):reverseLight.mul(ao).add(local).add(ambientReturn)
  const rearIncoming=off?vec3(0):rearLight
  const rearColour=calibrated?
    rearPort.R.mul(rearFacing)
      .add(rearPort.T.mul(rearIncoming).mul(dot(n,r).negate().max(0)).mul(reverse)):
    sheet.dye.mul(reverseLight.mul(.62).mul(ao).add(local).add(flux.y.mul(.13)))
  const sheetAbsorption=sheet.dye.max(.009).log().mul(-.49).add(1.09)
  const opacity=calibrated?rearPort.total.max(1e-10).log().negate():sheetAbsorption.mul(sheetMass).mul(exitPath)
  const layer=behindYarns(rearColour,options.mobile,opacity,calibrated,1,options.viewLayers)
  material.userData.underlayer=layer
  // A continuous lay per lock, with smaller fibre deviations underneath.
  const napAxis=TBNViewMatrix.mul(vec3(sn.mul(-LENGTH/WIDTH),cs,0)).normalize()
  const tiltNap=napAxis.mul(lock.mul(.079).add(decal.mul(.046)).add(.027))
  const napNormal=mix(n,normal,.45).add(tiltNap).normalize()
  const coat=fleece(table,napNormal,v,rough.mul(.83).add(.143))
  const wisps=nap.a.sub(MEAN_COVERAGE).mul(.16).add(fibre.a.sub(MEAN_COVERAGE).mul(.19)).add(whiskers.mul(.314))
  const pile=wisps.mul(1.38).add(loft.mul(.26)).add(lock.mul(.482)).add(decal.mul(.142)).add(.55).mul(compression.mul(-.32).add(1))
  const weight=pile.mul(dense.mul(-.25).add(1)).clamp(.11,.88)
  const finish=radiance=>{
    material.colorNode=radiance.max(0)
    material.userData.atmosphere=options.atmosphere
    material.addEventListener('dispose',()=>{
      thread.dispose()
      tile.dispose()
      clothLoft.dispose()
      bundles.dispose()
      variation.dispose()
      table.dispose()
      trace?.texture.dispose()
      motif?.dispose()
      window?.dispose()
      material.userData.underlayer?.dispose()
    })
    return material
  }

  if(calibrated){
    const frame=yarnFrame({thread,rest,n,v,side,backup:t,ratio:thickness,contact:pressure,density:mass,regular})
    // Dye and loose twist affect local packing. They do not multiply the
    // final highlights or change the collision count of an outer shell.
    const localMass=regular?mass:mass.mul(grain.mul(-.48).add(1))
    const medium=textileSlab({...slab,mask,dense,packing:localMass})
    const field=exchange({motif,st,lean,tint,dye,density,warp,amount,loft:clothLoft,t,b,
      window,incident:visibility.mul(beam),options})
    const smallFold=creases&&options.creases!==false?creases.tilt(st,edge.mul(MM),side):vec2(0)
    const tufts=pileEnabled?raisedNap({tile,air,coord:st,at:rest.mul(MM),drift:drift.mul(MM),frame,nv,v,n,k,r,side,compression,lock,pixelMM:fuzzPixelMM(),stroke}):null
    const reliefField={tufts,smallFold,loft,lock,packing,heightSlope:bundleSlope,tilt:napTilt,compression}
    const response=textileResponse({frame,medium,field,options,n,v,nv,k,r,normal,reliefField,oldKey:keyYarn,
      oldRim:rimYarn,hairLight:sky.mul(window.inAir(studioPosition())),rough,thread,grain,layer,local,sky,skylight,visibility,lamp,keyLight:cool.mul(studio.x),
      flux,ao,reverse,cavity,edge,comb,side,coat,weight,roll,whiskers,veil,weave,napAxis,
      rootMM:rest.add(drift.mul(.38)).add(thread.offset.mul(.24)).mul(MM)})
    return finish(optics.debug?opticalDebug(optics.debug,frame,response):response.radiance)
  }
  // The pinned legacy graph is deliberately isolated for same-frame A/B.
  // A backlit single ply retains dye colour. The transmitted lobe has
  // more chroma than either broad skylight or white scatter from the nap.
  const dyed=tonal.mul(-1.25).add(1).saturate()
  const selectivity=dye.max(.009).div(tonal.max(.03)).pow(.29)
  const chroma=mix(vec3(1),selectivity,dyed)
  // Path length, illuminated side and optical density determine escape.
  // A broad source does not collimate around the camera normal.
  const rear=skylight.add(sky.mul(visibility).mul(lamp.forward).mul(chroma).mul(dyed.mul(2.1).add(2.055)))
  const stain=options.layers===false?vec3(1):layer.escape.mul(.885).add(.115)
  // Average rear incidence over a broad distribution of fibre normals.
  const rearCosine=rd.mul(.605).sub(.26)
  const litBack=throughLight(rear,rearCosine,exitPath,density.add(inlay.mul(.39)),rimYarn.back,absorption)
  const through=throughLight(keyLight,kd,exitPath,density,keyYarn.back,absorption)
    .add(litBack.mul(stain))
  // The diffuse exchange kernel follows the material on either side
  // of a fold, never blurring across unrelated surfaces in the image.
  const diffuse=vec3(flux.y).mul(absorption.mul(density).mul(-1.38).exp())
    .mul(stain).mul(beam.mul(.35).add(.23))
  const forwardWeight=options.scatter===false?.16:.09
  const backLight=mix(through,diffuse,forwardWeight).mul(reverse.pow(1.14))
  let cloth
  if(options.scatter!==false){
    const field=exchange({motif,st,lean,tint,dye,density,warp,amount,loft:clothLoft,
      t,b,window,incident:visibility.mul(beam),options})
    cloth=felt({dye,density,nv,warp,lock,compression,dense,t,b,v,n,k,r,options,local,ao,reverse,
      faceLight,litYarn,cavity,backLight,exchange:field,sky,skylight,keyLight,stain,flux,
      absorption,exitPath,rear,rd,kd,wrapped})
  }else{
    // Comparison path. Same shape, yarn normals, shadows and exposure.
    const indirect=options.localDye===false?dye:nearbyDye(motif,st,lean,tint,dye,density,warp,amount)
    const slab=pileTransport(indirect,density,nv)
    const single=options.multiple===false
    const reflectance=single?slab.reflection.sub(slab.multipleReflection):slab.reflection
    const transmitted=single?slab.transmission.sub(slab.multipleTransmission):slab.transmission
    // The direct yarn and inter-fibre paths partition the same light.
    // Retain a broad multiscattered component even on the shadow side.
    const loftFraction=lock.mul(.31).add(.63).sub(dense.mul(.116)).clamp(.36,.84)
    const fibreBody=mix(dye,reflectance,loftFraction)
    const reflectedCloth=fibreBody.mul(faceLight.mul(ao).add(local)).mul(cavity)
    const rearDiffuse=rear.mul(wrapped(rearCosine.negate())).mul(stain)
      .add(keyLight.mul(wrapped(kd.negate()))).add(diffuse.mul(.57))
    const multiple=transmitted.mul(rearDiffuse).mul(reverse).mul(1.12)
    const scattered=mix(dye.max(.009).pow(.24).mul(backLight),multiple,loftFraction.mul(.61)).mul(ao)
    cloth=options.transmission===false?reflectedCloth:reflectedCloth.add(scattered)
  }
  // A matte yarn core under a rough scattering coat. Allocate energy
  // to each layer once. No independent highlight on the folded ground.
  const fibres=keyFront.mul(keyYarn.front).add(backFront.mul(rimYarn.front)).mul(.025)
  const reflected=keyLight.mul(coat.lobe(k)).mul(thread.keyVisibility)
    .add(rearLight.mul(coat.lobe(r)).mul(thread.rimVisibility))
  const downColour=dye.max(.009).pow(.69)
  const wall=n.y.mul(-.5).add(.5).mul(.086).add(.019).mul(ao)
  const glint=reflected.mul(ao).mul(.83).add(local).add(wall)
  const base=cloth.mul(.975).add(downColour.mul(fibres).mul(ao))
  const coating=coat.albedo.mul(weight)
  const dressed=mix(base,downColour.mul(glint),coating)

  // Only exposed tips at the cut edge and grazing fibres can carry
  // forward-scattered light past the silhouette. Suppress it under folds.
  const end=st.x.min(st.x.oneMinus()).mul(LENGTH)
  const loose=edge.min(end.mul(1.74))
  const spread=fwidth(loose).mul(.49).add(.007)
  const tufts=loose.div(spread).negate().exp().mul(float(.007).div(spread))
  const grazing=dot(napNormal,v).abs().saturate().oneMinus()
  const ridge=grazing.pow(rough.mul(2.1).add(1.5)).mul(dot(napNormal,r).abs().mul(.61).add(.73))
  const tips=ridge.mul(1.21).add(tufts.mul(2.31)).mul(weight)
  const exposed=stain.mul(.43).add(.57).mul(ao).mul(litYarn)
  // A finite subset of the exposed fibre coat turns light towards the
  // lens. Saturation replaces the old unbounded additive contour.
  const phase=tips.mul(-1.14).exp().oneMinus().mul(.70)
  const tipColour=dye.max(.014).pow(.51).mul(sunLight).mul(exposed).mul(2.22)
  const coatLight=dressed.add(tipColour.sub(dressed).max(0).mul(phase))
  const plain=mix(cloth,downColour.mul(glint),grazing.pow(3).mul(.19))
  const surface=options.sheen===false?cloth:options.sheen==='plain'?plain:coatLight
  let radiance=surface.mul(compression.mul(-.065).add(1)).mul(contact.mul(.25).add(1))

  // A second, independent path travels straight through the weave. Against
  // a fold this carries the next layer's colour. Through an open silhouette
  // it carries the actual wall. At grazing angles the yarns close the gaps.
  if(options.gaps!==false){
    const holes=density.mul(exitPath.mul(.74).add(.26)).mul(-1.83).exp()
    // A minority of rays see through a clear gap. Most meet at least a
    // little of the coloured down hanging across the opening.
    const open=holes.mul(dye.max(.012).pow(.53).mul(.81).add(.19)).mul(thread.coverage).saturate()
    radiance=mix(radiance,layer.image.mul(chroma),open)
  }
  radiance=radiance.mul(grain.add(1))
  return finish(radiance)
}
