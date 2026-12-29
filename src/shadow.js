import {
  DoubleSide, FrontSide, HalfFloatType, LinearMipmapLinearFilter, Mesh, MeshBasicNodeMaterial, OrthographicCamera,
  RenderTarget, Scene, Vector3
} from 'three/webgpu'
import { rearAperture } from './aperture.js'
import { shadowKernel } from './post-kernel.js'
import { Fn, If, screenUV, dot, mix, modelWorldMatrix, normalViewGeometry, positionLocal, smoothstep, texture, vec2, vec3, vec4 } from 'three/tsl'

// Transparent black marks empty space in the two resolved maps. A nonzero
// RGB channel (positive dye transmission) also counts in case a sample lies
// on the zero-height plane. Never threshold partial coverage away.
function occupied(map,uv,level){
  const patch=map.sample(uv).level(level)
  return patch.a.abs().add(patch.r).greaterThan(0)
}

// Project a second view from the bright part of the rear window. RGB carries
// light transmitted by the nearest blocker, A carries its height above the
// far plane. Do not project camera framing offsets into the studio.
export function backWindow(axis,dye,density,mobile,post={},transmission=null,atelier=false,image) {
  const {size,span,disk,minRadius,growth,frontLod,foldLod,airMip,foldMip}=shadowKernel(mobile)
  const target=new RenderTarget(size,size,{
    type:HalfFloatType, samples:4,
    generateMipmaps:true, minFilter:LinearMipmapLinearFilter
  })
  const second=new RenderTarget(size,size,{type:HalfFloatType,samples:4,generateMipmaps:true,minFilter:LinearMipmapLinearFilter})
  target.texture.name='Window first layer'
  second.texture.name='Window second layer'
  const stop=rearAperture(atelier,image)
  const scene=new Scene()
  const eye=new OrthographicCamera(-5,5,5,-5,.1,13)
  eye.position.copy(axis).multiplyScalar(6)
  eye.lookAt(0,0,0)
  const right=new Vector3(1,0,0).applyQuaternion(eye.quaternion)
  const up=new Vector3(0,1,0).applyQuaternion(eye.quaternion)
  const x=vec3(right.x,right.y,right.z),y=vec3(up.x,up.y,up.z)
  const dir=vec3(axis.x,axis.y,axis.z)
  const projection={
    span,
    unproject:(st,w)=>x.mul(st.x.sub(.5).mul(span)).add(y.mul(st.y.oneMinus().sub(.5).mul(span))).add(dir.mul(w)),
    project:(point,w)=>{
      const z=dot(point,dir.xy).negate().add(w).div(dir.z)
      const p=vec3(point,z)
      return vec2(dot(p,x),dot(p,y).negate()).div(span).add(.5)
    }
  }
  const xyz=modelWorldMatrix.mul(vec4(positionLocal,0)).xyz
  const h=dot(xyz,dir).add(5)
  const pass=new MeshBasicNodeMaterial({side:DoubleSide})
  const cosine=normalViewGeometry.z.abs()
  const path=density.div(cosine.mul(.59).add(.41))
  const through=transmission?transmission(cosine):dye.max(.01).pow(.62).mul(path.mul(-.96).exp())
  pass.fragmentNode=vec4(through,h)
  const projected=texture(target.texture)
  const peeled=new MeshBasicNodeMaterial({side:DoubleSide})
  // The second surface is relevant when a pleat folds back on itself.
  // Material UVs and the ray length are evaluated again on that surface.
  peeled.fragmentNode=Fn(()=>{
    const color=through.toVar()
    const front=projected.sample(screenUV).level(0).a
    h.greaterThanEqual(front.sub(.008)).discard()
    return vec4(color,h)
  })()

  let proxy
  function render(renderer,cloth){
    if(!proxy){
      // Only outward-facing entries cast shadows. The reverse skin of
      // a single layer can never be the next blocker of that layer.
      const coat=cloth.userData.coat
      if(coat?.fine)pass.side=peeled.side=FrontSide
      if(coat?.gpu)for(const mat of [pass,peeled])coat.gpu.apply(mat)
      proxy=new Mesh(coat?.fine?coat.mesh.geometry:cloth.geometry,pass)
      proxy.frustumCulled=false
      scene.add(proxy)
    }
    proxy.quaternion.copy(cloth.quaternion)
    // Three r188's GL backend auto-builds mip levels before it resolves
    // MSAA. Rebuild after the resolve, or penumbra sizing lags a frame
    // and a paused first view differs from an identical later view.
    const manual=renderer.backend.isWebGLBackend===true
    target.texture.mipmapsAutoUpdate=!manual
    second.texture.mipmapsAutoUpdate=!manual
    const saved=renderer.getRenderTarget()
    proxy.material=pass
    scene.name=target.texture.name
    renderer.setRenderTarget(target)
    renderer.render(scene,eye)
    renderer.setRenderTarget(saved)
    if(manual)renderer.backend.generateMipmaps(target.texture)
    proxy.material=peeled
    scene.name=second.texture.name
    renderer.setRenderTarget(second)
    renderer.render(scene,eye)
    renderer.setRenderTarget(saved)
    if(manual)renderer.backend.generateMipmaps(second.texture)
  }
  function dispose(){
    second.dispose()
    peeled.dispose()
    stop.dispose()
    pass.dispose()
    target.dispose()
  }

  // Receiver-plane depth correction prevents the surface from shadowing
  // itself on steep folds. Integrate transmission over the light opening.
  const at=vec2(dot(xyz,x),dot(xyz,y).negate()).div(span).add(.5)
  const n=normalViewGeometry,c=dot(n,dir)
  const tilt=vec2(dot(n,x),dot(n,y).negate()).mul(c.div(c.mul(c).add(.024)))
  const folded=texture(second.texture)
  // Estimate penumbra size over a finite patch. A nearest-depth sample
  // jumps at the silhouette and changes all the offsets at once.
  const gap=projected.sample(at).level(mobile?2.93:3.15).a.sub(h).max(0)
  // The penumbra grows as the occluder moves off the receiving fold.
  const spread=smoothstep(.015,.96,gap).mul(growth).add(minRadius)
  // A filtered depth at a silhouette is a fractional mixture of the
  // receiver and the blocker. Estimate their separation on four sides,
  // then let that partial coverage soften the beam without lifting the
  // umbra where a second sheet is close to the first.
  let gapMax=gap
  for(const [a,b] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const d=vec2(a,b).mul(.139)
    const z=projected.sample(at.add(d.div(span))).level(1.65).a
    gapMax=gapMax.max(z.sub(h).add(dot(d,tilt)))
  }
  const cutoff=gapMax.mul(.945).clamp(.14,1.45)
  const count=disk.length
  let sum=vec3(0),sunlight=vec3(0),frontLight=vec3(0)
  for(const [u,v] of disk){
    const d=vec2(u,v).mul(spread)
    const st=at.add(d.div(span))
    const occluder=projected.sample(st).level(foldLod)
    const delta=occluder.a.sub(h).add(dot(d,tilt))
    const shade=smoothstep(.032,cutoff,delta)
    sum=sum.add(occluder.rgb.oneMinus().mul(shade))
    const next=folded.sample(st).level(foldLod)
    const nextGap=next.a.sub(h).add(dot(d,tilt))
    const t=mix(vec3(1),occluder.rgb,smoothstep(.02,cutoff,delta))
    frontLight=frontLight.add(t)
    sunlight=sunlight.add(t.mul(mix(vec3(1),next.rgb,smoothstep(.024,.40,nextGap))))
  }
  const confidence=smoothstep(.10,.41,c.abs())
  const colour=sum.div(count).oneMinus()
  const visibility=broad=>mix(vec3(broad),colour,confidence.mul(mobile ? .5 : .62))
  // A bilinear mip-5 lookup sees at least 16 base texels in each direction.
  // The disk plus both trilinear footprints fit inside 15.64 (desktop)
  // or 12.71 (mobile). Only skip the rear reads if every one is empty AND
  // the receiver plane is above their zero clear depth throughout the disk.
  const filtered=post.shadow===false?sunlight:Fn(()=>{
    // Compute the front taps before branching so both illumination terms
    // reuse them and the backend emits each front texture lookup only once.
    const value=frontLight.toVar()
    const crossesZero=h.lessThan(spread.mul(tilt.length()))
    If(occupied(folded,at,foldMip).or(crossesZero),()=>{
      value.assign(sunlight)
    })
    return value
  })()
  const beam=broad=>mix(vec3(broad),filtered.div(count),smoothstep(.058,.33,c.abs()))
  // The air and the loose hairs also see the window's silhouette. Use
  // a softly filtered blocker here, without a surface normal for bias.
  function inAir(p,air=false,skipEmpty=post.air!==false,layers=2){
    const light=stop.at(p,air)
    if(!layers)return light
    const st=vec2(dot(p,x),dot(p,y).negate()).div(span).add(.5)
    const height=dot(p,dir).add(5)
    const blocker=projected.sample(st).level(frontLod)
    const gap=blocker.a.sub(height)
    const shade=smoothstep(.035,.26,gap)
    const next=folded.sample(st).level(foldLod)
    const deep=smoothstep(.055,.30,next.a.sub(height))
    const incoming=mix(vec3(1),blocker.rgb,shade)
    const transmission=layers===1?incoming:incoming.mul(mix(vec3(1),next.rgb,deep))
    if(!air||!skipEmpty)return transmission.mul(light)
    // Every peeled layer lies behind a front layer. Its complete LOD 1/2
    // support is <6 base texels, inside mip 4's guaranteed radius of 8.
    const visible=vec3(1).toVar()
    If(occupied(projected,st,airMip).or(height.lessThan(0)),()=>{
      visible.assign(transmission)
    })
    return visible.mul(light)
  }
  return {visibility,beam,inAir,stop,atelier,projection,render,dispose,targets:{front:target,fold:second}}
}
