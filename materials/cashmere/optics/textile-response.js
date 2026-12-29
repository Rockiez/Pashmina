import { dot, float, mix, positionView, smoothstep, vec3 } from 'three/tsl'
import { strandFilter } from './strand-filter.js'
import { MM } from '../dimensions.js'
import { resolvedFuzz, fuzzPixelMM } from './fuzz-share.js'
import { viewFlux, yarnDirections } from './balanced-directions.js'
import { textilePorts,scatterBudget,gapSurvival,crossMean } from './textile-slab.js'
import { gapRadiance } from './gap-transport.js'

// The studio gives the irradiance of each light divided by pi for a
// normally illuminated plane. Each directional term below supplies ONE
// projected cosine. The symmetric wrap models a finite source footprint.
function cosine(c,sigma){
  return c.mul(c).add(sigma*sigma).sqrt().add(c).mul(.5/Math.sqrt(1+sigma*sigma))
}
export function textileResponse({frame,medium,field,options,n,v,nv,k,r,normal,reliefField,hairLight,
  oldKey,oldRim,rough,thread,grain,layer,local,sky,skylight,visibility,lamp,
  keyLight,flux,ao,reverse,cavity,edge,comb,side,coat,weight,roll,whiskers,veil,weave,napAxis,rootMM}){
  const {optics}=options
  const unlit=optics.black||optics.blackCloth
  const zero=vec3(0)
  const source=x=>unlit?zero:x
  const fine=optics.geometry?grain:float(0)
  const defocus=smoothstep(.25,2.23,positionView.z.add(layer.focus).abs()
    .mul(layer.focus.div(positionView.z.negate().max(.1))).mul(layer.magnification))
  // A rear hole smaller than the projected lens footprint contributes
  // its expected open area, not a screen-space punctual light. Preserve
  // the measured joint area including side and contact conditioning.
  const clear=mix(frame.openFraction,frame.meanFraction,defocus.mul(.90))
  const q=options.gaps===false?float(0):clear.mul(gapSurvival(medium,fine))
  const inFocus=frame.crossMass.div(frame.rawOpen.oneMinus().max(.001)).saturate()
  // The conditional area is already filtered in each family before
  // forming their joint event. Never add a second layer to a lone yarn.
  const cross=optics.joint?frame.intersection.cross:mix(float(crossMean),inFocus,defocus.mul(-.23).add(.29))
  const resolved=frame.resolve.x.max(frame.resolve.y).mul(defocus.mul(-.94).add(1))
  const ports=textilePorts(medium,{optics,open:q,cross,resolved})
  const exit=ports.direction(nv)
  const outgoing=optics.direct?viewFlux({frame,medium,optics,gap:exit.gap}):exit
  const brush=optics.geometry?strandFilter({frame,at:rootMM,defocus}):null
  const a=source(keyLight),sun=source(sky.mul(visibility).mul(lamp.incident))
  const b=sun.add(source(skylight))
  const diffuseWindow=source(sky.mul(field.light).add(skylight))
  const {tufts,smallFold,loft,lock,packing,heightSlope,tilt,compression}=reliefField
  // Distinguish the light intercepted between combed locks from the
  // regular twill below. Average at the yarn and fibre scales separately.
  const fibres=brush?brush.extent.mul(.79).add(brush.curl.mul(.47))
    .add(weave.mul(1.42)).add(veil.mul(1.38)).add(lock.mul(.25)):float(0)
  const flock=brush?fibres.add(loft.mul(.73)).clamp(-.57,.83):float(0)
  // Height and packing share the same underlying yarn bundles. Keep
  // their full projected area above, but count the trough only once.
  const groove=fibres.add(loft.mul(.40)).add(packing.mul(.18)).negate().clamp(0,.57)
  const hollow=tufts?tufts.cover.mul(-.69).sub(tufts.tip.mul(.54)).max(0).mul(tufts.free):float(0)
  const occluded=brush&&options.lockShadow!==false?groove.mul(.34).add(hollow.mul(.24)).negate().exp():float(1)
  const back=reverse.mul(ao.sqrt()),top=ao.mul(cavity).mul(occluded)
  // Only the diffuse part of the opening is visible along -V. Project
  // it onto the local back face, then integrate through the camera-side
  // stack. The oblique shaft is shadowed in light space exactly once.
  const exitSky=source(sky.mul(lamp.glazing).mul(layer.escape))
  const skyShare=smoothstep(.015,.67,dot(n,r).negate()).mul(.23)
  const baseNormal=optics.geometry?normal:n.add(frame.surface.warp.mul(thread.tilt.x)).add(frame.surface.weft.mul(thread.tilt.y)).normalize()
  // Preserve the material frame on an upside-down fold. A change in
  // the shape of the cloth reverses with the skin, a lock of down sits
  // above its local face. Only the latter can be laid flat by touch.
  const slope=tilt.mul(.53).add(heightSlope.mul(1.46))
    .add(brush&&options.strandSlope!==false?brush.slope.mul(.76):0)
    .mul(compression.mul(-.34).add(1))
  const bump=q=>frame.surface.warp.mul(q.x).add(frame.surface.weft.mul(q.y))
  const bent=n.add(bump(smallFold)).normalize()
  const lifted=tufts&&options.strandSlope!==false?bump(tufts.slope).mul(tufts.far.mul(.12).add(.59)):zero
  const fibreNormal=brush?bent.add(baseNormal.sub(n).mul(.57)).add(bump(slope)).add(lifted).normalize():
    mix(n,baseNormal,.68).normalize()
  // Beer attenuation through an isolated circular 15 um strand. The
  // mean parallel chord is pi*d/4. This is a single pass, much shorter
  // than the folded path in a compact ground yarn.
  // A short chord can leave one fibre and enter a neighbour. Treat the
  // unresolved coat as a two-hit ensemble, deeper in the dense body.
  const clump=fine.mul(-2.4).add(1.71).add(brush?brush.extent.mul(-.56):0)
  const strandTint=medium.plyA.mul(-Math.PI*.015/4).mul(clump).exp()
  // Resolve outer fuzz in projected area. Statistical coverage is the
  // remaining area under the alpha-over geometry, never an additive rim.
  const edgeMM=edge.mul(MM)
  const grazing=nv.oneMinus()
  const hem=edgeMM.max(0).mul(-.522).exp()
  const wall=side.mul(side).saturate().oneMinus()
  const coloured=medium.dense
  const spread=optics.geometry?weight.mul(.42).add(.77).add(fine.mul(1.41))
    .add(whiskers.mul(.28)).add(veil.mul(.86)).add(weave.mul(.08)).clamp(.48,1.45):float(1)
  // Integrate the radially exposed shell around a fold, including where
  // the normal points almost at the lens. Far from the turn, projected
  // free fibres occupy less area and follow the lay of the yarns.
  const chord=nv.mul(nv).mul(.939).add(.061).inverseSqrt()
  const tuft=hem.mul(.42).add(roll.mul(.013))
    .add(grazing.pow(3).mul(.204)).add(.058).mul(chord)
  const tau=tuft.add(wall.mul(.75)).mul(spread).mul(coloured.mul(-.43).add(1))
  const f0=tau.mul(medium.squeeze.mul(.45).sub(1)).exp().oneMinus()
  const outer=brush?f0.add(f0.mul(f0.oneMinus()).mul(flock.mul(1.13))):f0
  // Adjacent tips obscure part of the backing, even at normal incidence.
  // Only occupy the projected area left between the old free ends.
  const grouping=tufts?tufts.cover.mul(.75).add(tufts.tip.mul(1.47)).clamp(-.73,1.34):float(0)
  const load=tufts?tufts.free.mul(tufts.mid.mul(-.15).add(.394)).mul(chord.sqrt().min(1.4))
    .mul(hem.mul(-.52).add(1)).mul(coloured.mul(-.26).add(1))
    .mul(smoothstep(.009,.038,fuzzPixelMM()).mul(.37).add(.63)):float(0)
  const depth=load.mul(grouping.add(1))
  const intercepted=depth.negate().exp().oneMinus()
  const raised=outer.oneMinus().mul(intercepted)
  const f=tufts?outer.add(raised):outer
  const bundle=mix(napAxis,frame.surface.warp,frame.warpWeight.mul(.38)).normalize()
  const sharing=resolvedFuzz({pixelMM:fuzzPixelMM(),nv,density:comb.b.mul(1.12).add(.40),edgeMM,
    side,coverage:f,pileTips:!!tufts&&optics.pileTips,mobile:options.mobile,underfur:options.underfur!==false,brim:options.brim!==false,
    representation:optics.fuzz?optics.representation:'statistical'})
  const ltc=coat.albedo.saturate()
  function illuminate(light,beam,soft,original,visibility,sourceRad){
    const dirs=yarnDirections({frame,optics,light,rough,sourceRad,defocus,medium,old:original})
    const axis=dot(bent,light),micro=dot(fibreNormal,light)
    const alignment=axis.mul(.34).add(micro.mul(.66))
    const pos=cosine(micro,sourceRad),neg=cosine(micro.negate(),sourceRad)
    const reflected=cosine(alignment,sourceRad),transmitted=cosine(alignment.negate(),sourceRad)
    // Use the same backing plane as the exit port for the layer path.
    // The smaller slopes rotate the projected lighting, not the slab.
    const entry=ports.direction(dot(n,light))
    let R,T,avgR,avgT
    if(optics.direct){
      const hit=outgoing.gap.oneMinus()
      R=beam.mul(dirs.r).mul(pos).mul(hit)
      T=beam.mul(dirs.t).mul(neg).mul(hit)
    }else{
      const budget=scatterBudget(ports,entry,outgoing)
      const x=budget.reflection,y=budget.transmission
      if(tufts){
        avgR=beam.mul(x.shaped).add(soft.mul(x.diffuse)).mul(cosine(axis,.24))
        avgT=beam.mul(y.shaped).add(soft.mul(y.diffuse)).mul(cosine(axis.negate(),.24))
      }
      R=beam.mul(x.shaped).mul(dirs.r).mul(pos).add(soft.mul(x.diffuse).mul(reflected))
      T=beam.mul(y.shaped).mul(dirs.t).mul(neg).add(soft.mul(y.diffuse).mul(transmitted))
    }
    const cast=visibility.mul(top)
    const broadSun=light===r&&!optics.direct
    const rearYarn=broadSun?mix(T.mul(back),exitSky.mul(outgoing.T).mul(nv).mul(back),skyShare):T.mul(back)
    const lit=R.mul(cast).add(light===r&&options.rearTransmission===false?zero:rearYarn)
    // The free ends above the fabric receive light on a cylinder,
    // including when the backing is edge-on. Their reciprocal spherical
    // phase has a mean of 1. E/pi -> E/(4pi) therefore introduces .25,
    // independent of the backing's projected cosine.
    const axial=dot(bundle,light).mul(dot(bundle,v))
    const u=frame.surface.warp,w=frame.surface.weft
    const p=dot(u,light),q=dot(w,light),x=dot(u,v),y=dot(w,v)
    const oriented=brush?brush.orientation.x.mul(p.mul(x).sub(q.mul(y)))
      .add(brush.orientation.y.mul(p.mul(y).add(q.mul(x)))):float(0)
    // Positive, mean-one Henyey–Greenstein transport, broad enough
    // to cover the window. Reserve an axial contribution for the
    // reciprocal anisotropy of fibres brushed along the moving fold.
    const g=.434,cosLV=dot(v,light)
    const hg=cosLV.mul(2*g).add(1+g*g).pow(-1.5).mul(1-g*g)
    const linear=cosLV.mul(-.39).sub(axial.mul(.32)).sub(oriented.mul(.18)).add(1)
    // Low absorption preserves the forward peak through pale tips.
    // The spherical exponential is normalized over 4pi just like HG.
    const kappa=3.16
    const forward=cosLV.add(1).mul(-kappa).exp().mul(2*kappa/(1-Math.exp(-2*kappa)))
    const clear=dot(strandTint,vec3(.213,.715,.072))
    const phase=mix(mix(linear,hg,.78),forward,smoothstep(.69,1,clear).mul(.62))
    const rearMask=smoothstep(-.53,.35,axis).oneMinus()
    const clearance=hem.mul(.75).add(grazing.mul(.62)).add(.30)
    const occlusion=mix(top,back,rearMask).mul(mix(float(1),clearance.saturate(),rearMask))
    const intercept=mix(occlusion,float(1),hem.mul(.87))
    const hair=phase.mul(.25).mul(intercept)
    // The LTC accounts for those tips still contained by a visible
    // front hemisphere. Reserve that share before adding its response.
    const particle=light===r?mix(beam,source(hairLight),hem.mul(.63)):beam
    const offAxis=particle.mul(mix(hair,coat.lobe(light).mul(cast),ltc.mul(.23)))
    // Integrated forward hemisphere mass of each spherical phase. The
    // return is strongest on the exposed side of the radial shell.
    const cone=clear.mul(.22).add(.595)
    const fuzz=broadSun?mix(offAxis,exitSky.mul(cone).mul(intercept),skyShare):offAxis
    let clothReturn=lit
    if(avgR){
      const transmittedLight=broadSun?mix(avgT,exitSky.mul(outgoing.T).mul(nv),skyShare):avgT
      clothReturn=avgR.mul(ao).mul(occluded)
        .add(light===r&&options.rearTransmission===false?zero:transmittedLight.mul(back))
    }
    return {lit,fuzz,clothReturn,...dirs}
  }
  const K=illuminate(k,a,a,oldKey,thread.keyVisibility,.102)
  const L=illuminate(r,b,diffuseWindow,oldRim,thread.rimVisibility,.061)
  // Broad illumination is evaluated with its hemisphere-integrated
  // coefficients. Only the dye exchange and indirect return are filtered.
  const diffuseReturn=optics.atelier?vec3(.057,.052,.048):vec3(.104)
  const backingReturn=optics.atelier?vec3(.087,.071,.057):vec3(.14)
  const fill=source(local.add(diffuseReturn.mul(flux.x).mul(ao)))
  const returnLight=source(backingReturn.mul(flux.y).mul(back))
  const direct=K.lit.add(L.lit)
  const other=fill.mul(outgoing.R).mul(cavity).add(returnLight.mul(outgoing.T))
  const window=source(sky.mul(visibility).mul(lamp.forward))
  const through=gapRadiance({frame,v,n,r,layer,window,mist:source(skylight),
    missed:L.caught.oneMinus(),optics})
  const C=outgoing.C
  const yarn=direct.add(other).add(through.mul(C))
  const light=K.fuzz.mul(ao).add(L.fuzz).add(fill.mul(.16)).add(returnLight.mul(.26))
  const nap=light.mul(strandTint)
  let coatLight=nap
  if(tufts){
    // The down beneath the outer hairs exchanges light with the ground.
    // A broad cylinder lobe, shifted by the direction of the combed lock,
    // changes with the fold and the eye. Use actual incident sources.
    function layReturn(dir,source){
      const along=dot(napAxis,dir),eye=dot(napAxis,v)
      const softness=along.mul(eye).mul(-.44).add(1)
      const wrap=dot(fibreNormal,dir).mul(.36).add(.60)
      const shade=mix(top,back,smoothstep(-.48,.33,dot(n,dir)).oneMinus())
      return source.mul(softness).mul(wrap).mul(shade).mul(.41)
    }
    const caught=layReturn(k,a).add(layReturn(r,b)).add(fill.mul(.22)).add(returnLight.mul(.16))
    // Only the occluded patch of yarn loses some of its sharp angular
    // variation. Keep the original phase and weave in the openings.
    const buried=K.clothReturn.add(L.clothReturn)
    const base=mix(direct,buried,tufts.mid.mul(-.49).add(.53))
    // Short-range exchange of directional light between low and high
    // patches. Convert mean-centred excess mass to a per-covered-area
    // contrast. Bound it at thin patches. Never scale indirect light
    // or transmission through an open pore with this approximation.
    const excess=grouping.mul(load).div(intercepted.max(.025))
    const scatter=excess.mul(tufts.mid.mul(-.14).add(.75)).clamp(-.80,.46).add(1)
    const under=base.mul(scatter).add(other).add(through.mul(C)).mul(.91)
      .add(nap.mul(.026)).add(caught.mul(strandTint.mul(strandTint)).mul(.064))
    const innerShare=raised.div(f.max(.0001))
    coatLight=mix(nap,under,innerShare)
  }
  let below=yarn
  if(tufts&&options.lockShadow!==false){
    // Shadow the two incident directions separately, less for a source
    // behind the cloth. The light-side intersection can only dim a ray.
    const cast=(ray,dir)=>{
      const weight=smoothstep(-.4,.35,dot(n,dir)).mul(.31).add(.13)
      const shadow=ray.clamp(0,1.48).mul(weight)
      return shadow.mul(load).negate().exp()
    }
    const ka=cast(tufts.key,k),rb=cast(tufts.sun,r)
    // Indirect and open-area returns already lose the fraction intercepted
    // on the way to the eye. No second correction for angular coverage.
    below=K.lit.mul(ka).add(L.lit.mul(rb)).add(other).add(through.mul(C))
  }
  let radiance=mix(below,coatLight,sharing.remaining)
  if(optics.probe){
    const diag={
      lit:vec3(b.r,top,back),angles:vec3(nv,dot(n,r).mul(.5).add(.5),dot(fibreNormal,r).mul(.5).add(.5)),grip:vec3(fine.add(.5),weight,edgeMM.add(1)),
      open:vec3(outgoing.gap,frame.rawOpen,C.g),coat:vec3(sharing.geometric,sharing.remaining,ltc),
      pattern:vec3(comb.g,comb.b,frame.warpWeight),source:vec3(a.g,b.g,diffuseWindow.g)
    }
    radiance=diag[optics.probe]??radiance
  }
  return {radiance,tau:medium.tau,
    R:outgoing.R,T:outgoing.total,resolved:sharing.resolved,wave:L.wave}
}
