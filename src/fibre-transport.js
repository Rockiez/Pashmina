import { dot, float, mix, texture, vec2, vec3 } from 'three/tsl'
import { LENGTH, WIDTH, MM } from './dimensions.js'
import { studioPosition } from './aperture.js'
import { yarnDye } from './yarn.js'
import { pileTransport } from './pile.js'

// First millimetres of transport, too short to represent on the animation
// lattice. Sample real neighbouring yarn mass, dye and occluded skylight.
// Positions remain on this piece of the cloth even where screenspace rays
// see an unrelated fold immediately behind it.
export function exchange({motif,st,lean,tint,dye,density,warp,amount,loft,t,b,window,incident,options}){
  const axis=vec2(1,lean).normalize(),across=vec2(axis.y.negate(),axis.x)
  const d=float(1.38/MM).div(density.clamp(.63,1.78))
  const dimensions=vec2(LENGTH,WIDTH),point=studioPosition()
  const map=motif&&options.localDye!==false?texture(motif):null
  const mass=texture(loft)
  const along=warp.mul(.29).add(.52)
  let light=incident.mul(.68),colour=dye.mul(.68),weight=float(.68)
  for(const w of [true,false]){
    const strength=w?along:along.oneMinus()
    const length=w?d:d.mul(.51)
    const direction=w?axis:across
    // Symmetric exchange around the yarn. A denser neighbouring lock
    // shortens the mean free path. Clamp UV and the corresponding 3D
    // distance together at the rolled edge.
    for(const sign of [-1,1]){
      const delta=direction.mul(length).mul(sign).div(dimensions)
      const at=st.add(delta).saturate()
      const run=dot(at.sub(st).mul(dimensions),direction)
      const localMass=mass.sample(at).r.mul(1.5).add(.25)
      const k=strength.mul(.5).div(localMass.mul(.76).add(.24))
      const nearby=map?yarnDye(tint,map.sample(at).rgb,amount).dye:dye
      const irradiance=options.shadows===false?incident:
        window.inAir(point.add((w?t:b).mul(run)))
      light=light.add(irradiance.mul(k))
      colour=colour.add(nearby.mul(k))
      weight=weight.add(k)
    }
  }
  // Keep broad area-light shadowing in the result. A low-resolution
  // secondary visibility estimate must never open a new hole in the umbra.
  const spread=light.div(weight).min(incident.mul(1.48).add(.015))
  return {dye:colour.div(weight),light:mix(incident,spread,.55)}
}

// A ballistic yarn interior and a layer of down occupy separate fractions
// of the footprint. Their reflection and transmission share those fractions.
// Direct rays keep the resolved crossing normal. Only later collisions use
// the broad incident field and the two diffused fluxes from the loom.
export function felt({dye,density,nv,warp,lock,compression,dense,t,b,v,n,k,r,options,local,ao,reverse,
  faceLight,litYarn,cavity,backLight,exchange,sky,skylight,keyLight,stain,flux,absorption,exitPath,
  rear,rd,kd,wrapped}){
  const u=dot(t,v),w=dot(b,v)
  const directional=mix(w.mul(w),u.mul(u),warp)
  const bias=directional.mul(.26).add(.128).add(lock.mul(.112))
    .mul(compression.mul(-.36).add(1)).clamp(.045,.49)
  const slab=pileTransport(exchange.dye,density,nv,bias)
  const loft=lock.mul(.29).add(.52).sub(dense.mul(.107)).sub(compression.mul(.16)).clamp(.28,.78)
  const transmit=options.transmission!==false
  const one=options.multiple===false
  const r1=slab.reflection.sub(slab.multipleReflection)
  const t1=slab.transmission.sub(slab.multipleTransmission)
  const broad=sky.mul(exchange.light).add(skylight)
  const soft=keyLight.mul(wrapped(dot(n,k))).add(broad.mul(wrapped(dot(n,r))))
  const keyReturn=keyLight.mul(wrapped(dot(n,k).negate()))
  const rimReturn=broad.mul(wrapped(dot(n,r).negate().mul(.72).add(.19))).mul(stain)
  // The diffuse tail is coloured by the same blocked window as the
  // front. An unlit pleat has no independent ambient transmission term.
  const source=keyLight.mul(.39).add(broad.mul(.61))
  const broadFront=soft.mul(.79).add(source.mul(flux.x).mul(.21))
  const broadBack=keyReturn.add(rimReturn.mul(1.78)).mul(.78)
    .add(source.mul(flux.y).mul(.22).mul(stain))
  const directFront=faceLight.mul(ao).add(local)
  const softFront=broadFront.mul(litYarn).mul(ao).add(local)
  const directBack=rear.mul(wrapped(rd.negate().mul(.605).add(.26))).mul(stain)
    .add(keyLight.mul(wrapped(kd.negate())))
  const rMany=one?vec3(0):slab.multipleReflection.mul(softFront)
  const tMany=one?vec3(0):slab.multipleTransmission.mul(broadBack)
  const pileFront=r1.mul(directFront).add(rMany)
  const pileBack=t1.mul(directBack).add(tMany).mul(reverse)
  // Reserve the largest straight-through probability (normal entry)
  // before assigning energy to reflection from the compact ground yarn.
  const reserve=absorption.mul(density).mul(exitPath.mul(.60).add(.40)).negate().exp()
  const core=dye.mul(reserve.oneMinus()).mul(directFront)
  const coreBack=dye.max(.009).pow(.24).mul(backLight)
  const reflection=mix(core,pileFront,loft).mul(cavity)
  const transmission=mix(coreBack,pileBack,loft).mul(ao)
  return transmit?reflection.add(transmission):reflection
}
