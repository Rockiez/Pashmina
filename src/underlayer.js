import {
  AdditiveBlending, Color, HalfFloatType, DepthTexture, DoubleSide, FrontSide, LinearMipmapLinearFilter, LineBasicNodeMaterial, LineSegments, Mesh, MeshBasicNodeMaterial, QuadMesh, RenderTarget, Scene, Vector2
} from 'three/webgpu'
import { vec2, vec3, vec4, cameraProjectionMatrix, textureSize, cameraNear, cameraFar, mix, smoothstep, uniform, perspectiveDepthToViewZ, positionView, screenUV, texture } from 'three/tsl'

// Depth peel for the small open area between yarns. Draw just the moving
// cloth, then discard that nearest surface to see the next fold (or wall).
// Keep the front depth exact for the peel. Resolve the rear colour and
// the optical depth with independent subpixel coverage at their edges.
export function behindYarns(colour, mobile=false, opticalDepth=vec3(1), calibrated=false) {
  // Reuse this draw's colour attachment for a soft projected silhouette.
  const first = new RenderTarget(1,1,{
    depthTexture:new DepthTexture(1,1),
    generateMipmaps:true,minFilter:LinearMipmapLinearFilter
  })
  const next = new RenderTarget(1,1,{samples:4,type:HalfFloatType})
  // Optical depth adds along the camera ray. Every further intersection
  // contributes once, including layers hidden from the second colour pass.
  const stack=new RenderTarget(1,1,{type:HalfFloatType,depthBuffer:false,samples:4})
  const pigment=prefilter(next.texture),density=prefilter(stack.texture,calibrated)
  const black=new Color(0)
  const size=new Vector2()
  const silhouette=new MeshBasicNodeMaterial({side:DoubleSide})
  // Pack coverage, defocus and distance for the first surface.
  // Filtering their ratio extends the true focus into the silhouette.
  const focus=uniform(8),magnification=uniform(1)
  const error=positionView.z.add(focus).abs().mul(focus.div(positionView.z.negate().max(.1)))
  silhouette.colorNode=vec3(1,smoothstep(.25,2.23,error.mul(magnification)),positionView.z.negate().div(cameraFar))
  const peel=new MeshBasicNodeMaterial({side:DoubleSide})
  const z=perspectiveDepthToViewZ(texture(first.depthTexture,screenUV).r,cameraNear,cameraFar)
  peel.maskNode=positionView.z.lessThan(z.sub(.002))
  // Filter colour and optical separation together. A single nearest depth
  // would switch kernels abruptly where the second fold ends.
  const separation=z.sub(positionView.z).max(0)
  // Bound radiance before convolution at subpixel, grazing triangles.
  peel.outputNode=vec4(calibrated?colour:colour.clamp(0,6),separation.div(separation.add(.42)))
  const absorb=new MeshBasicNodeMaterial({
    transparent:true,blending:AdditiveBlending,side:DoubleSide,
    depthTest:false,depthWrite:false,forceSinglePass:true
  })
  absorb.maskNode=peel.maskNode
  absorb.colorNode=opticalDepth
  const scene=new Scene()
  // The free tassels have their own depths. Include their moving lines
  // in the focus field, but never make them an opaque occluder in the peel.
  let shell,fringe
  function includeFringe(geometry){
    const material=new LineBasicNodeMaterial({transparent:true,opacity:.61,depthWrite:false})
    material.colorNode=silhouette.colorNode
    fringe=new LineSegments(geometry,material)
    fringe.matrixAutoUpdate=false
    fringe.frustumCulled=false
    scene.add(fringe)
  }
  function render(renderer,cloth,camera,background) {
    if(!shell){
      // A closed solid is entered at a front face and left at a back
      // face. Count only entries. This also measures focus and occlusion
      // on the outside of the actual rolled section at extreme close-up.
      const coat=cloth.userData.coat
      if(coat?.fine)for(const pass of [silhouette,peel,absorb])pass.side=FrontSide
      if(coat?.gpu)for(const pass of [silhouette,peel,absorb])coat.gpu.apply(pass)
      shell=new Mesh(coat?.fine?coat.mesh.geometry:cloth.geometry,silhouette)
      shell.matrixAutoUpdate=false
      shell.frustumCulled=false
      scene.add(shell)
    }
    renderer.getDrawingBufferSize(size)
    const scale=Math.min(mobile ? .63 : .70,1344/Math.max(size.x,size.y))
    const w=32*Math.ceil(size.x*scale/32),h=32*Math.ceil(size.y*scale/32)
    stack.setSize(w,h)
    first.setSize(w,h)
    next.setSize(w,h)
    cloth.updateWorldMatrix(true,false)
    shell.matrix.copy(cloth.matrixWorld)
    shell.matrixWorldNeedsUpdate=true
    const saved=renderer.getRenderTarget()
    scene.background=black
    shell.material=silhouette
    if(fringe){
      fringe.visible=true
      fringe.matrix.copy(shell.matrix)
      fringe.matrixWorldNeedsUpdate=true
    }
    renderer.setRenderTarget(first)
    renderer.render(scene,camera)
    if(fringe)fringe.visible=false
    scene.backgroundNode=background?.isNode?background:null
    scene.background=scene.backgroundNode?null:background
    shell.material=peel
    renderer.setRenderTarget(next)
    renderer.render(scene,camera)
    scene.backgroundNode=null
    scene.background=black
    shell.material=absorb
    renderer.setRenderTarget(stack)
    renderer.render(scene,camera)
    pigment.render(renderer,w,h)
    density.render(renderer,w,h)
    renderer.setRenderTarget(saved)
  }
  function dispose(){
    fringe?.material.dispose()
    pigment.dispose()
    density.dispose()
    absorb.dispose()
    stack.dispose()
    first.dispose()
    next.dispose()
    silhouette.dispose()
    peel.dispose()
  }
  const tight=pigment.image,wide=pigment.diffuse
  const image=mix(tight.rgb,wide.rgb,mix(tight.a,wide.a,.65).mul(.84))
  const straight=density.image.rgb.negate().exp()
  let escape
  if(calibrated){
    // A finite window subtends an angle at the receiving fold. A
    // blocker close to that fold casts a much narrower penumbra. Use
    // the same filtered second depth as the dyed return to suppress
    // unstable kernel changes when a further surface ends.
    const a=mix(tight.a,wide.a,.76).clamp(0,.9998)
    const gap=a.mul(.42).div(a.oneMinus())
    const projected=gap.div(gap.sub(positionView.z).max(.001))
      .mul(cameraProjectionMatrix.element(1).y.abs()).mul(.5*.055)
    escape=mix(straight,density.cone(projected),.945)
  }else{
    const broad=density.diffuse.rgb.negate().exp()
    escape=mix(straight,broad,.63)
  }
  return {image,escape,targets:{first,next,stack},raw:next.texture,tight,focus,magnification,includeFringe,mask:first.texture,depth:first.depthTexture,render,dispose}
}

// Separable Gaussian. A pair of adjacent taps becomes a single linear
// sample at their weighted centre. No high mip level or depth lookup
// sits between the two passes, even at odd canvas dimensions.
function prefilter(source,transmittance=false){
  const target=new RenderTarget(1,1,{type:HalfFloatType,depthBuffer:false,
    ...(transmittance?{generateMipmaps:true,minFilter:LinearMipmapLinearFilter}:{})})
  const material=new MeshBasicNodeMaterial({depthTest:false,depthWrite:false})
  const quad=new QuadMesh(material)
  const pixel=vec2(1).div(vec2(textureSize(texture(source))))
  const blur=(src,axis)=>{
    const gauss=x=>Math.exp(-.5*(x/2.82)**2)
    // For the cone, average transmitted *intensity*, not optical
    // depth. The first stage integrates one pixel pair at a time.
    const take=uv=>transmittance?vec4(src.sample(uv).rgb.negate().exp(),1):src.sample(uv)
    let sum=take(screenUV),norm=1
    for(let i=1;i<=7;i+=2){
      const a=gauss(i),b=gauss(i+1),w=a+b
      const offset=pixel.mul(axis).mul(i+b/w)
      sum=sum.add(take(screenUV.sub(offset)).add(take(screenUV.add(offset))).mul(w))
      norm+=2*w
    }
    return sum.div(norm)
  }
  const raw=texture(source)
  material.fragmentNode=blur(raw,vec2(1,0))
  const diffuse=blur(texture(target.texture),vec2(0,1))
  let image=vec4(0)
  for(const i of [-1,0,1])for(const j of [-1,0,1]){
    const uv=screenUV.add(pixel.mul(vec2(i,j)).mul(1.2))
    image=image.add(raw.sample(uv).mul((i===0?6:5)*(j===0?6:5)/256))
  }
  function cone(fraction){
    // Match variance of the 3x3 binomial tent in the selected mip.
    // Stop within 5.2% of the sensor height. Near the border of a
    // small field the rest of the aperture has no screen-space data.
    const sigma=fraction.min(.052).div(pixel.y).max(2.2)
    const lod=sigma.log2().sub(.28).max(0)
    let s=vec3(0)
    const integrated=texture(target.texture)
    for(const i of [-1,0,1])for(const j of [-1,0,1]){
      const d=pixel.mul(vec2(i,j)).mul(sigma).mul(1.23)
      const tap=integrated.sample(screenUV.add(d)).level(lod).rgb
      s=s.add(tap.mul((i===0?2:1)*(j===0?2:1)/16))
    }
    return s
  }
  return {image,diffuse,cone,render(renderer,w,h){
    target.setSize(w,h)
    renderer.setRenderTarget(target)
    quad.render(renderer)
  },dispose(){target.dispose();material.dispose()}}
}
