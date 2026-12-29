import {
  HalfFloatType, MeshBasicNodeMaterial, QuadMesh, RenderTarget, Vector2, Vector3
} from 'three/webgpu'
import {
  Fn, Loop, dot, float, fract, mix, perspectiveDepthToViewZ, screenCoordinate, screenUV,
  smoothstep, texture, uniform, vec2, vec3, vec4
} from 'three/tsl'
import { asNode, sun } from './aperture.js'

// Each medium has a matching full-resolution optical depth integral.
// Keep the original depth ramp for the old lighting comparisons.
const frontZ=4,sigma=.015
const farAir={backZ:-4.7,start:-1.56,end:.91,ramp:-2.43,baseDensity:.058}
export const foldAir={backZ:-3.1,centre:[-.32,.22,.59],radii:[6.45,3.85,3.02],baseDensity:.031}
const scaleByRadii=p=>p.div(vec3(...foldAir.radii))
const relative=p=>scaleByRadii(p.sub(vec3(...foldAir.centre)))

// A smooth bank of suspended particles in studio space. Only the base
// density extends all the way back to the window. The squared falloff
// makes both the density and its slope continuous at the boundary.
function cloud(p){
  const q=relative(p)
  const weight=dot(q,q).oneMinus().max(0)
  return weight.mul(weight)
}

// Integrate the same density used in the ray march at full camera
// resolution. Along a ray, 1 - |q|² = b - a (t - centre)². Clip the
// antiderivative at both intersections with the ellipsoid.
function cloudIntegral(origin,ray,length){
  const p=relative(origin),v=scaleByRadii(ray)
  const a=dot(v,v)
  const centre=dot(p,v).negate().div(a)
  const nearest=p.add(v.mul(centre))
  const b=dot(nearest,nearest).oneMinus().max(0)
  const extent=b.div(a).sqrt()
  const primitive=t=>{
    const u=t.clamp(extent.negate(),extent)
    const d=u.mul(u).mul(a)
    return u.mul(b.mul(b).add(d.mul(d.mul(.2).sub(b.mul(2/3)))))
  }
  const mass=primitive(length.sub(centre)).sub(primitive(centre.negate())).max(0)
  return mass.mul(1-foldAir.baseDensity).add(length.mul(foldAir.baseDensity))
}
function integral(length,lo,hi){
  const span=hi-lo,x=length.sub(lo),u=x.div(span).saturate()
  return u.mul(u).mul(u).mul(u.mul(-.5).add(1)).mul(span).add(x.sub(span).max(0))
}
function densityIntegral(length,{backZ,start,end,ramp,baseDensity}){
  const rise=integral(length,frontZ-end,frontZ-start)
  const fall=integral(length,frontZ-ramp,frontZ-backZ)
  return length.mul(baseDensity).add(rise.sub(fall).mul(1-baseDensity))
}

// Integrate the light reaching the lens through a shallow volume of air.
// The light projection and the blockers are shared with the yarns. A fixed
// substep is used at each pixel, so scrubbing never relies on frame history.
export function studioAir(camera,light,depth,mobile,post={},layers=null) {
  // The old bank was almost entirely upstream of the folds. Put the
  // denser part around the cloth and a short way towards the camera,
  // where light escaping through each fold can actually reach it.
  const medium=layers===null?farAir:foldAir
  const {backZ,start,end,ramp,baseDensity}=medium
  const buffer=new RenderTarget(1,1,{type:HalfFloatType,depthBuffer:false})
  buffer.texture.name='Window air scattering'
  const material=new MeshBasicNodeMaterial({depthTest:false,depthWrite:false})
  const steps=mobile?22:34
  const origin=uniform(new Vector3())
  const gate=uniform(new Vector2())
  const pixel=uniform(new Vector2())
  const size=new Vector2()
  const power=uniform(1)
  const air=Fn(()=>{
    const ray=vec3(screenUV.sub(.5).mul(gate),-1).toVar()
    const sheet=perspectiveDepthToViewZ(texture(depth,screenUV).r,float(camera.near),float(camera.far)).negate()
    const first=origin.z.sub(frontZ).max(.01)
    const last=sheet.min(origin.z.sub(backZ))
    const step=last.sub(first).max(0).div(steps).toVar()
    const jitter=fract(fract(dot(screenCoordinate.xy,vec2(.06711056,.00583715))).mul(52.982))
    const offset=fract(fract(dot(screenCoordinate.yx,vec2(.04387,.01357))).mul(37.459))
    const p=origin.add(ray.mul(first.add(step.mul(jitter.mul(.65).add(offset.mul(.35)))))).toVar()
    const delta=ray.mul(step).toVar()
    const energy=vec3(0).toVar()
    // Integrate to the visible surface. Leave some air downstream of the
    // folded cloth, so the overlaid shadow of a moving hem can reach it.
    const extinction=float(1).toVar()
    const distance=step.mul(ray.length()).toVar()
    const opticalStep=post.air===false?null:distance.mul(power).mul(-sigma).toVar()
    Loop(steps,()=>{
      // Keep the same jittered ray through the moving folds. The light can
      // reject empty shadow-map regions without dropping any air samples.
      const visible=light.inAir(p,true,post.air,layers??2)
      const back=layers===null?smoothstep(backZ,ramp,p.z).mul(smoothstep(start,end,p.z).oneMinus()):cloud(p)
      const dust=back.mul(1-baseDensity).add(baseDensity)
      const tau=opticalStep?opticalStep.mul(dust):distance.mul(dust).mul(power).mul(-sigma)
      const pass=tau.exp().toVar()
      energy.addAssign(visible.mul(extinction).mul(pass.oneMinus()))
      extinction.mulAssign(pass)
      p.addAssign(delta)
    })
    const angle=dot(ray.normalize(),asNode(sun)).saturate()
    const g=.42
    const phase=float(1-g*g).div(float(1+g*g).sub(angle.mul(2*g)).pow(1.5))
    const scatter=energy.mul(phase).mul(layers===null?7.34:6.53)
    return vec4(scatter,sheet)
  })
  material.fragmentNode=air()
  const quad=new QuadMesh(material)
  quad.name=buffer.texture.name
  const sample=texture(buffer.texture)
  function composite(rgb,depth,coverage=null) {
    // Depth-aware reconstruction prevents a bright beam behind the cloth
    // from spilling over a foreground silhouette at reduced resolution.
    let total=vec3(0),weight=float(0)
    let farTotal=vec3(0),farWeight=float(0)
    for(const [x,y] of [[0,0],[.88,.54],[-.88,-.54],[-.54,.88],[.54,-.88]]){
      const tap=sample.sample(screenUV.add(pixel.mul(vec2(x,y))))
      const d=tap.a.sub(depth)
      const w=d.mul(d).mul(4.6).add(1).reciprocal().mul(x===0?2:1)
      total=total.add(tap.rgb.mul(w))
      weight=weight.add(w)
      if(coverage){
        const far=smoothstep(camera.far-3,camera.far,tap.a).mul(x===0?2:1)
        farTotal=farTotal.add(tap.rgb.mul(far))
        farWeight=farWeight.add(far)
      }
    }
    // The edge belongs partly to the wall and partly to the shawl.
    // Combine the two ray lengths with the same fractional coverage.
    let haze=total.div(weight.add(.06))
    const first=origin.z.sub(frontZ).max(.01)
    const span=origin.z.sub(backZ).sub(first)
    let length=depth.sub(first).clamp(0,span)
    if(coverage){
      haze=mix(farTotal.div(farWeight.add(.06)),haze,coverage)
      length=mix(span,length,coverage)
    }
    const ray=vec3(screenUV.sub(.5).mul(gate),-1)
    const rayScale=ray.length()
    const distance=first.sub(origin.z.sub(frontZ))
    const density=layers===null?
      densityIntegral(length.add(distance),medium).sub(densityIntegral(distance,medium)):
      cloudIntegral(origin.add(ray.mul(first)),ray,length)
    const clear=density.mul(rayScale).mul(-sigma).mul(power).exp()
    return rgb.mul(clear).add(light.atelier?haze:vec3(1.389,1.104,.807).mul(haze))
  }
  function render(renderer,cloth,lens) {
    renderer.getDrawingBufferSize(size)
    const scale=Math.min(mobile ? .39 : .41,(mobile?500:840)/Math.max(size.x,size.y))
    const w=Math.max(1,Math.round(size.x*scale)),h=Math.max(1,Math.round(size.y*scale))
    buffer.setSize(w,h)
    pixel.value.set(1/w,1/h)
    const aperture=2*Math.tan(camera.fov*Math.PI/360)
    gate.value.set(aperture*camera.aspect,-aperture)
    origin.value.subVectors(camera.position,cloth.position)
    const ambient=(1-.69*lens.flight-.85*lens.detail)*(.58+.42*lens.near)
    power.value=ambient+(.19-ambient)*(lens.study??0)
    const previous=renderer.getRenderTarget()
    renderer.setRenderTarget(buffer)
    quad.render(renderer)
    renderer.setRenderTarget(previous)
  }
  return {render,composite,target:buffer,dispose(){buffer.dispose();material.dispose()}}
}
