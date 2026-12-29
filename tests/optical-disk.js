// Equal projected solid angle. Phi runs round the yarn normal, q=sin²θ
// runs from centre to limb. The integral of each displayed π f is its
// ordinary arithmetic mean. C is a discrete ray, stored separately.
import * as T from 'three/webgpu'
import { screenUV, uniform, float, vec2, vec3, vec4, mix } from 'three/tsl'
import { overlap } from '../materials/cashmere/optics/yarn-frame.js'
import { pairDirection, yarnDirections } from '../materials/cashmere/optics/balanced-directions.js'
import { textilePorts, scatterBudget } from '../materials/cashmere/optics/textile-slab.js'
import { prepareAtlas } from '../materials/cashmere/optics/optical-atlas.js'
import { raySlice } from './ply-rays.mjs'

export const qWidth=320,qHeight=192
export function vectors(width=qWidth,height=qHeight){
  const phi=screenUV.x.mul(2*Math.PI),r=screenUV.y.sqrt()
  const omega=vec3(r.mul(phi.cos()),screenUV.y.oneMinus().sqrt(),r.mul(phi.sin()))
  function point(i){
    const x=(i%width+.5)*2*Math.PI/width,q=(Math.floor(i/width)+.5)/height
    return [Math.sqrt(q)*Math.cos(x),Math.sqrt(1-q),Math.sqrt(q)*Math.sin(x)]
  }
  return {omega,point}
}
export function disk(renderer,width=qWidth,height=qHeight){
  const target=new T.RenderTarget(width,height,{type:T.HalfFloatType,depthBuffer:false})
  const materials=[]
  const {omega,point}=vectors(width,height)
  const fixed=uniform(new T.Vector3(0,1,0)),depth=uniform(0),k=uniform(0),b=uniform(0)
  const side=uniform(1),swap=uniform(0),power=uniform(1),orientation=uniform(0)
  const projected=uniform(27),source=uniform(.061),segment=uniform(14.127),idStart=uniform(252)
  const coverage=uniform(new T.Vector3(1,.649,.8)),reverse=uniform(1),transmit=uniform(0)
  const useCoverage=uniform(0)
  const area=uniform(.649),gap=uniform(.0079)
  const n=width*height
  const quad=rgba=>{
    const material=new T.MeshBasicNodeMaterial({depthWrite:false,depthTest:false})
    materials.push(material)
    material.fragmentNode=rgba
    const view=new T.QuadMesh(material)
    return async()=>{
      const saved=renderer.getRenderTarget()
      renderer.setRenderTarget(target)
      view.render(renderer)
      renderer.setRenderTarget(saved)
      const src=await renderer.readRenderTargetPixelsAsync(target,0,0,width,height)
      const gl=renderer.backend.isWebGLBackend
      if(src.length!==4*n)throw Error('Projected integral requires aligned rows')
      const values=new Float32Array(3*n)
      for(let j=0;j<height;j++){
        const row=gl?height-1-j:j
        for(let i=0;i<width;i++)for(let c=0;c<3;c++){
          const raw=src[4*(width*row+i)+c]
          const f=src.BYTES_PER_ELEMENT===2?T.DataUtils.fromHalfFloat(raw):raw
          if(!Number.isFinite(f)||f<0)throw Error('Nonphysical sample at '+i+','+j+' = '+f)
          values[3*(j*width+i)+c]=f
        }
      }
      return values
    }
  }
  function ply(optics){
    prepareAtlas(optics)
    const gain={higher:float(1),surface:float(1)}
    const fit=pairDirection({wi:fixed,wo:omega,h:depth,optics,gain,sigmaA:k})
    const axial=fixed.z.mul(omega.z)
    const raw=optics.direct
    const r=raw?fit.r.mul(fit.flux.reflection):mix(axial.mul(-.32).add(1),fit.r,.54)
    const t=raw?fit.t.mul(fit.flux.transmission):mix(axial.mul(-.58).add(1),fit.t,.54)
    const sample=quad(vec4(r,t,raw?fit.flux.clear:float(0),1))
    return async slice=>{
      fixed.value.fromArray(slice.wi)
      depth.value=slice.h
      k.value=slice.sigmaA
      return sample()
    }
  }
  // This is the production yarn BSDF in the plane of its local normal,
  // with no geometric visibility, studio, display transform or lens.
  // Reverse the quadrature to measure white illumination at the same view.
  function cloth(optics){
    prepareAtlas(optics)
    const wi=mix(fixed,omega,swap),wo=mix(omega,fixed,swap)
    const c=orientation.cos(),s=orientation.sin()
    const local=w=>vec3(c.mul(w.x).sub(s.mul(w.z)),w.y,s.mul(w.x).add(c.mul(w.z)))
    const cross=w=>{const v=local(w);return vec3(v.z.negate(),v.y,v.x)}
    const family=(transform,h,id)=>({h,local:transform,wo:transform(wo),yarnId:id,
      projectedWidth:projected,pixelMM:vec2(.0105,.018).mul(float(27).div(projected)),alongMM:segment})
    const order=mix(coverage.z,coverage.z.oneMinus(),reverse.lessThan(0).select(1,0))
    const joined=overlap(coverage.x,coverage.y,order)
    const front=reverse.greaterThan(0).select(.83,.21)
    const other=reverse.greaterThan(0).select(.21,.83)
    const familyForFace=(convert,h,id)=>family(w=>{
      const a=convert(w)
      return vec3(a.x.mul(reverse),w===wi?mix(a.y,a.y.negate(),transmit):a.y,a.z)
    },h.mul(reverse),id)
    const frame={side,warp:familyForFace(local,depth,vec2(idStart,0)),
      weft:familyForFace(cross,depth.mul(-.58),vec2(idStart.add(53),1)),
      warpWeight:mix(front,joined.warpWeight,useCoverage),otherWeight:mix(other,joined.otherWeight,useCoverage)}
    const ports=textilePorts({dye:{k:vec3(k),b:vec3(b)},side},
      {optics,cross:mix(area,joined.cross,useCoverage),open:gap})
    const entry=ports.direction(wi.y),exit=ports.direction(wo.y)
    const budget=scatterBudget(ports,entry,exit)
    const dirs=yarnDirections({frame,optics,light:wi,rough:float(.63),sourceRad:source,
      defocus:float(0),medium:{}})
    const response=(p,d)=>p.shaped.x.mul(d).add(p.diffuse.x)
    const r=response(budget.reflection,dirs.r),t=response(budget.transmission,dirs.t)
    const sample=quad(vec4(vec3(mix(r,t,transmit),t,ports.direction(fixed.y).C.x).mul(power),1))
    return async p=>{
      fixed.value.fromArray(p.wi)
      depth.value=p.h
      k.value=p.k
      b.value=p.b
      gap.value=p.open
      area.value=p.cross
      transmit.value=p.transmit?1:0
      reverse.value=p.transmit<0?-1:1
      side.value=p.side*reverse.value
      useCoverage.value=p.cover?1:0
      if(p.cover)coverage.value.fromArray(p.cover)
      projected.value=p.pixels??27
      segment.value=p.segment??14.127
      idStart.value=p.idStart??252
      source.value=p.source??.061
      swap.value=p.swap??0
      power.value=p.power??1
      orientation.value=p.angle??0
      return sample()
    }
  }
  function trace(slice){
    const values=new Float32Array(3*n)
    const {reflection,transmission,surfaceFraction:f,clear}=slice.flux
    for(let i=0;i<n;i++){
      const a=slice.evaluate(point(i))
      values[3*i]=(a.surfaceReflection*f+a.higherReflection*(1-f))*reflection
      values[3*i+1]=a.higherTransmission*transmission
      values[3*i+2]=clear
    }
    return values
  }
  function dispose(){target.dispose();materials.forEach(m=>m.dispose())}
  return {quad,ply,cloth,trace,dispose,width,height}
}

export function integrate(pixels){
  const y=[0,0,0]
  for(let i=0;i<pixels.length;i++)y[i%3]+=pixels[i]
  const [R,T,C]=y.map(t=>t*3/pixels.length)
  return {R,T,C,energy:R+T+C}
}

export function differences(a,b){
  const p=[],meanA=integrate(a),meanB=integrate(b)
  let square=0,ref=0,l1=0,max=0,darkPeak=0,dark=0
  const tv=[0,0]
  for(let i=0;i<a.length;i++){
    const j=i%3
    if(j>1)continue
    const v=a[i],u=b[i],e=Math.abs(v-u)
    const channel=j?'T':'R'
    tv[j]+=Math.abs(v/(meanA[channel]||1)-u/(meanB[channel]||1))
    max=Math.max(max,e)
    square+=e*e;ref+=v*v;l1+=e
    if(Math.max(v,u)>=.001)p.push(e/Math.max(1e-8,.5*(v+u)))
    else{dark++;darkPeak=Math.max(darkPeak,e)}
  }
  p.sort((a,b)=>a-b)
  return {mae:l1*1.5/a.length,relativeRMS:Math.sqrt(square/Math.max(ref,1e-12)),max,
    tv:tv.map(t=>t*1.5/a.length),dark,darkPeak,
    relative:[.5,.95,.99,1].map(f=>p[Math.floor((p.length-1)*f)]??0)}
}

export async function comparePly(view,optics,{index=4,sigmaA=5}={}){
  const ref=raySlice({index,multi:optics.multi,sigmaA})
  const raw={...optics,balanced:false,direct:true,wave:false}
  const a=view.trace(ref),b=await view.ply(raw)(ref)
  return {a,b,description:{index,sigmaA,wi:ref.wi,h:ref.h,photons:ref.photons,flux:ref.flux,
    simulated:integrate(a),direct:integrate(b),difference:differences(a,b)}}
}
