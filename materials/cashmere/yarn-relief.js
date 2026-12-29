import {
  DataTexture, DataUtils, HalfFloatType, LinearFilter, LinearMipmapLinearFilter,
  RepeatWrapping, RGBAFormat
} from 'three/webgpu'
import {
  Break, Fn, If, Loop, dot, float, mix, positionView, smoothstep, struct, texture, vec2, vec3
} from 'three/tsl'
import { LENGTH, WIDTH, MM } from './dimensions.js'
import { GAUGE,placeGeometry } from './optics/optical-atlas.js'
import { ENDS, PICKS } from './loft.js'
import { field, generator } from './cashmere.js'

// A texel spans ~14.3 microns. Heights are relative to the mean surface
// of one skin. The range is part of the 0.49 mm cloth, not another shell.
export const COURSES=32, SAMPLES=32, RELIEF_MM=.116
const size=COURSES*SAMPLES
const soft=x=>{
  const t=Math.max(0,Math.min(1,x))
  return t*t*(3-2*t)
}
const high=(a,b)=>(a+b+Math.sqrt((a-b)*(a-b)+.0025))*.5

// A warp follows U. The weft at the same crossing takes the opposite
// course. Extend each yarn smoothly between its own crossing centres,
// leaving two adjacent floats on one side, then two on the other.
function crimp(t){
  const q=Math.sin((t+.5)*Math.PI*.5)
  return .269*q/Math.sqrt(.176+.824*q*q)
}

// The width of the loose envelope exceeds the compact, load-bearing core.
// Encode the two surfaces independently. Reversing a single height field
// would turn every open gap on the front into a protrusion on the back.
export function yarnHeights(detail=false,regular=false){
  // Gather sub-texel displacement and the two independent yarn radii at
  // the same samples as the two faces. These are not reconstructed from
  // the product of the open fractions.
  const gauge=detail&&!regular?new Float32Array(GAUGE*GAUGE*4):null
  const rng=generator(673499),half=DataUtils.toHalfFloat
  const data=new Uint16Array(4*size*size)
  const toX=field(rng,16,8),toY=field(rng,8,16)
  const warp=field(rng,16,32),weft=field(rng,32,16)
  const lockU=field(rng,64,128),lockV=field(rng,128,64)
  let sumHeight=0,sumGap=0
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const a=i+.5,b=j+.5
    const x=a/SAMPLES+(regular?0:.118*toX(a,b))
    const y=b/SAMPLES+(regular?0:.108*toY(a,b))
    const col=Math.round(x),row=Math.round(y)
    const u=Math.abs(x-col),v=Math.abs(y-row)
    const twistU=regular?0:lockU(a,b),twistV=regular?0:lockV(a,b)
    const yarnU=regular?0:.79*warp(a,row*SAMPLES)+.21*twistU
    const yarnV=regular?0:.79*weft(col*SAMPLES,b)+.21*twistV
    const ru=.404+.045*yarnU,rv=.418+.050*yarnV
    if(gauge){
      const g=((j>>1)*GAUGE+(i>>1))*4
      gauge[g]+=.25*(x-a/SAMPLES)
      gauge[g+1]+=.25*(y-b/SAMPLES)
      gauge[g+2]+=.25*ru
      gauge[g+3]+=.25*rv
    }
    // A soft skirt at the fibre fringe tapers away before the adjacent
    // centreline changes. This keeps the profile continuous at cell joins.
    const coverU=soft((ru+.086-v)/.202)*soft((.5-v)/.076)
    const coverV=soft((rv+.085-u)/.201)*soft((.5-u)/.075)
    const crestU=.59+.052*yarnU+.027*twistU-.152*(v/ru)**2
    const crestV=.59+.056*yarnV+.031*twistV-.152*(u/rv)**2
    const zU=crimp(x-row),zV=-crimp(col-y)
    const af=coverU*(crestU+zU),bf=coverV*(crestV+zV)
    const ab=coverU*(crestU-zU),bb=coverV*(crestV-zV)
    const front=high(af,bf),back=high(ab,bb)
    // Signed warp exposure cancels where only one family remains visible
    // on both faces. The aperture measures the *joint* gap through both.
    const visible=soft(.5+(af-bf)*3.8)-soft(.5+(ab-bb)*3.8)
    const gap=(1-coverU)*(1-coverV)
    const k=4*(j*size+i)
    data[k]=half(front)
    data[k+1]=half(back)
    data[k+2]=half(visible)
    data[k+3]=half(gap)
    sumHeight+=.5*(front+back)
    sumGap+=gap
  }
  if(gauge)placeGeometry(gauge)
  const map=new DataTexture(data,size,size,RGBAFormat,HalfFloatType)
  map.name='Handspun 2/2 twill · front, back, warp, aperture'
  map.userData.pivot=sumHeight/(size*size)
  map.userData.aperture=sumGap/(size*size)
  map.generateMipmaps=true
  map.minFilter=LinearMipmapLinearFilter
  map.magFilter=LinearFilter
  map.wrapS=map.wrapT=RepeatWrapping
  map.needsUpdate=true
  return map
}

// March from the top of the yarn envelope towards the cloth. Use a
// continuous stride so adding a step at the bottom cannot move all the
// preceding samples. Only the first sign change belongs to the viewer.
function intersection(height,origin,ray,pivot,quality){
  const top=origin.add(ray.mul(1-pivot))
  const error=t=>t.oneMinus().sub(height(top.sub(ray.mul(t))))
  // Shorten the stride near a possible tangent contact. Sampling evenly
  // misses a thin crest here, causing a whole background thread to flash.
  const reach=ray.length().mul(COURSES)
  const steps=reach.mul(quality.mul(48).add(10)).add(5).min(64).toVar()
  const minimum=steps.reciprocal().toVar()
  const maximum=reach.mul(quality.mul(5).add(5)).add(4).reciprocal().toVar()
  const fall=reach.mul(4.2).add(1).reciprocal().toVar()
  const lo=float(0).toVar(),hi=float(1).toVar()
  const above=error(lo).toVar(),below=float(0).toVar()
  Loop(steps.ceil().toInt(),()=>{
    const stride=above.mul(fall).clamp(minimum,maximum)
    const next=lo.add(stride).min(1).toVar()
    const d=error(next).toVar()
    If(d.lessThanEqual(0),()=>{
      hi.assign(next)
      below.assign(d)
      Break()
    })
    lo.assign(next)
    above.assign(d)
  })
  // A steep, fuzzy flank can cross the ray several times. Bracket before
  // interpolation rather than extrapolating a tangent through another ply.
  for(let i=0;i<2;i++){
    const mid=lo.add(hi).mul(.5).toVar()
    const d=error(mid).toVar()
    If(d.greaterThan(0),()=>{
      lo.assign(mid)
      above.assign(d)
    }).Else(()=>{
      hi.assign(mid)
      below.assign(d)
    })
  }
  const t=mix(lo,hi,above.div(above.sub(below).max(1e-6)).saturate())
  return ray.mul(float(1-pivot).sub(t))
}

// Height-field visibility in the two actual light directions. The gap
// above the ray is compared with an expanding cone for a soft area source.
// Do not darken the light incident from behind the cloth a second time.
function selfShadow(height,hit,z,light,n,project,amplitude,strength){
  const nl=dot(light,n)
  const visibility=float(1).toVar()
  If(nl.greaterThan(0).and(nl.lessThan(.995)),()=>{
    const stride=project(light).mul(vec2(PICKS/COURSES,ENDS/COURSES))
    const rise=nl.div(amplitude)
    let blocked=float(0)
    for(const mm of [.044,.102,.205,.351]){
      const obstruction=height(hit.add(stride.mul(mm))).sub(z).sub(rise.mul(mm))
      const occlusion=smoothstep(.022,.116+mm*1.26,obstruction)
      blocked=blocked.max(occlusion.mul(1-mm*.74))
    }
    visibility.subAssign(blocked.mul(.29).mul(strength).mul(smoothstep(0,.13,nl)))
  })
  return visibility
}

const YarnFields={
  offset:'vec2',slope:'vec2',over:'float',ridge:'float',cavity:'float',coverage:'float',lighting:'vec2'
}
const YarnSample=struct(YarnFields),YarnHit=struct({...YarnFields,open:'float'})

// Only the colour pass should request this node. The shadow and peel
// passes see the centre mesh once and use the integrated optical density.
export function createYarnRelief({rest,patch,side,n,v,k,r,thickness,tint,pom=true,optics,image}){
  const detail=!!optics?.active,regular=detail&&!optics.geometry
  const build=()=>yarnHeights(detail,regular)
  const map=image?image('relief',build,detail?(regular?1:2):0):build(),sampler=texture(map)
  const threads=vec2(PICKS*MM,ENDS*MM)
  // The centre of the first weft lies half a pitch from the cut end.
  // Pin transverse drift at each binding to match the returning yarns.
  const hem=rest.y.min(float(WIDTH).sub(rest.y)).mul(MM)
  const drift=regular?vec2(0):patch.rg.mul(.0061).mul(vec2(smoothstep(.03,8,hem),1))
  const course=rest.add(drift).mul(threads).sub(vec2(.5,0))
  const dx=course.dFdx(),dy=course.dFdy()
  const span=dx.mul(dx).add(dy.mul(dy)).sqrt()
  const major=span.x.max(span.y)
  const resolve=smoothstep(.092,.499,major).oneMinus()
  const band=smoothstep(.63,1.96,major.max(vec2(dx.x.sub(dx.y),dy.x.sub(dy.y)).length())).oneMinus()
  const diagonal=course.x.sub(course.y).add(.5).mul(Math.PI*.5).sin().mul(side).mul(band)
  const values=Fn(()=>{
    const slope=vec2(0).toVar(),offset=vec2(0).toVar()
    const over=diagonal.toVar(),ridge=float(0).toVar()
    const cavity=float(1).toVar(),coverage=float(1).toVar()
    const lighting=vec2(1).toVar()
    const open=detail?float(map.userData.aperture).toVar():null
    // All gradients are computed before either the varying LOD branch
    // or the early exit. Every texture read inside uses explicit LOD.
    const du=rest.dFdx().toVar(),dv=rest.dFdy().toVar()
    const px=positionView.dFdx().toVar(),py=positionView.dFdy().toVar()
    const gauge=thickness.toVar()
    const origin=course.div(COURSES).toVar()
    const blend=resolve.toVar()
    const level=major.mul(SAMPLES).max(1).log2().toVar()
    If(blend.greaterThan(0),()=>{
      const face=side.mul(.5).add(.5).toVar()
      const sample=uv=>sampler.sample(uv).level(level)
      const read=texel=>mix(texel.g,texel.r,face)
      const height=uv=>read(sample(uv))
      const nv=dot(n,v).abs().saturate()
      const amplitude=gauge.sub(1).mul(.27).add(1).clamp(.82,1.16).mul(RELIEF_MM).toVar()
      const shift=vec2(0).toVar()
      const depth=smoothstep(.10,.335,major).oneMinus()
      // Duals of the deformed screen-space basis preserve shear, scale
      // and handedness even on the reverse side. Never divide by n·v
      // at a grazing angle or unwrap the POM ray over a rounded rim.
      const a=py.cross(n).toVar(),b=n.cross(px).toVar(),det=dot(px,a)
      const inv=det.sign().div(det.abs().max(1e-12)).toVar()
      const project=dir=>du.mul(dot(dir,a)).add(dv.mul(dot(dir,b))).mul(inv).clamp(-1.7,1.7)
      if(pom){
        const mm=rest.min(vec2(LENGTH,WIDTH).sub(rest)).mul(MM)
        const edge=smoothstep(.055,.39,mm.x.min(mm.y))
        const angle=nv.div(nv.mul(nv).add(.0144))
        const weight=edge.mul(depth).mul(smoothstep(.03,.19,nv))
        If(weight.greaterThan(0),()=>{
          const ray=project(v).mul(vec2(PICKS,ENDS)).mul(angle).mul(amplitude)
            .mul(weight).div(COURSES).toVar()
          shift.assign(intersection(height,origin,ray,map.userData.pivot,depth))
        })
      }
      const hit=origin.add(shift).toVar()
      const point=sample(hit).toVar()
      const z=read(point).toVar()
      if(pom){
        If(depth.greaterThan(0),()=>{
          const key=selfShadow(height,hit,z,k,n,project,amplitude,depth)
          const rim=selfShadow(height,hit,z,r,n,project,amplitude,depth)
          lighting.assign(vec2(key,rim))
        })
      }
      offset.assign(shift.mul(COURSES).div(threads))
      const h=major.mul(.57).max(1/SAMPLES)
      const x=vec2(h.div(COURSES),0),y=vec2(0,h.div(COURSES))
      const dz=vec2(height(hit.sub(x)).sub(height(hit.add(x))),
        height(hit.sub(y)).sub(height(hit.add(y))))
      const gradient=dz.mul(vec2(PICKS,ENDS)).mul(amplitude).div(h.mul(2))
      // The compact thread sits beneath a veil of poorly aligned down.
      // Saturate its steepest slopes smoothly instead of introducing
      // hard glints and needle-like black creases between adjacent yarns.
      const veil=dot(gradient,gradient).mul(2.3).add(1).inverseSqrt()
      slope.assign(gradient.mul(veil).mul(.47).mul(blend))
      over.assign(mix(diagonal,point.b.mul(side),blend))
      ridge.assign(z.sub(map.userData.pivot).mul(3).clamp(-1,1).mul(blend))
      const valley=smoothstep(.19,.70,z).oneMinus()
      cavity.subAssign(valley.mul(.079).mul(blend))
      const aperture=point.a.sub(map.userData.aperture)
      if(detail)open.addAssign(aperture.mul(blend))
      coverage.addAssign(aperture.mul(1.86).mul(blend).mul(smoothstep(.15,.72,nv)))
    })
    // A turned fold may still resolve the warp across its width when
    // many picks share a single pixel. Keep that family's fundamental
    // instead of sharpening a mip level that also contains aliased wefts.
    If(span.x.min(span.y).lessThan(.49).and(blend.lessThan(1)),()=>{
      const pass=smoothstep(.15,.49,span).oneMinus().mul(blend.oneMinus())
      const warp=diagonal.mul(.5).add(.5)
      const weight=vec2(warp.oneMinus(),warp).mul(pass)
      const phase=course.mul(2*Math.PI)
      slope.addAssign(phase.sin().mul(weight).mul(.048))
      ridge.addAssign(dot(phase.cos(),weight))
    })
    if(detail)return YarnHit({offset,slope,over,ridge,cavity,coverage,lighting,open})
    return YarnSample({offset,slope,over,ridge,cavity,coverage,lighting})
  })().toVar()
  const lights=values.get('lighting')
  // Dyed down veils the contrast of the load-bearing core. Change the
  // slope and tonal contrast, never the registered crossing positions.
  const pale=tint?smoothstep(.07,.83,dot(tint,vec3(.213,.715,.072))):float(.6)
  const contrast=pale.mul(.184).add(.605)
  return {
    offset:values.get('offset'),coverage:values.get('coverage'),
    tilt:values.get('slope').mul(pale.mul(.183).add(.582)),cavity:values.get('cavity'),
    keyVisibility:lights.x,rimVisibility:lights.y,
    over:values.get('over').mul(contrast),ridge:values.get('ridge').mul(contrast),
    course,dx,dy,span,rawOpen:detail?values.get('open'):null,meanOpen:map.userData.aperture,
    overSignal:values.get('over'),hit:course.add(values.get('offset').mul(threads)),
    resolve,dispose:()=>map.dispose()
  }
}
