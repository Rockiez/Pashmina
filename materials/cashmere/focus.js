import { fabricPasses } from '../../engine/passes.js'
import { RenderPipeline, Vector2 } from 'three/webgpu'
import { Fn, If, dot, float, fract, pass, rtt, texture, textureSize, screenCoordinate, screenUV, smoothstep, uniform, vec2, vec3, vec4 } from 'three/tsl'
import { studioAir } from './atmosphere.js'
import { softDaylight } from './daylight.js'
import { focusKernel } from './post-kernel.js'
import { printLight } from './optics/atelier.js'
import { surroundLayers } from './optics/bounce.js'

// The first cloth pass carries both coverage and defocus. Reconstruct
// the latter across the silhouette before filtering the multisample colour.
// A background pixel touching an in-focus hem must not borrow a far blur.
export function cameraOptics(renderer,scene,camera,mobile,cloth) {
  const passes=cloth.material.userData
  const atelier=passes.optics?.atelier
  const inspect=passes.optics?.debug||passes.optics?.black||passes.optics?.blackCloth
  const layers=inspect?null:surroundLayers(passes.optics)
  const paper=softDaylight(passes.underlayer.mask,passes.tint,mobile,atelier,passes.backWindow,layers)
  const background=scene.backgroundNode=inspect?vec3(0):paper.radiance
  const air=!inspect&&passes?.backWindow && passes.underlayer && passes.atmosphere!==false ?
    studioAir(camera,passes.backWindow,passes.underlayer.depth,mobile,passes.post,layers):null
  const pipeline=new RenderPipeline(renderer)
  const frame=pass(scene,camera)
  frame.name='Cloth and fibres'
  const image=frame.getTextureNode()
  const spread=uniform(1),size=new Vector2()
  const pixel=vec2(1).div(vec2(textureSize(image)))
  const mask=texture(passes.underlayer.mask)
  const coverage=mask.sample(screenUV).level(1.96).r
  const edge=smoothstep(.002,.108,coverage.mul(coverage.oneMinus()))
  const near=mask.sample(screenUV).level(2.50).rg
  // Extend the depth of sparse strands continuously over their airy
  // gaps, retaining the smaller footprint wherever coverage is dense.
  const loose=mask.sample(screenUV).level(4.32).rg
  const field=near.add(loose.mul(smoothstep(.025,.44,near.r).oneMinus()))
  const coc=field.g.div(field.r.max(.024)).saturate()
  const lensFalloff=screenUV.sub(vec2(.57,.49)).length()
  const radius=coc.mul(4.45).add(smoothstep(.37,.82,lensFalloff).mul(.69)).mul(spread)
  const sigma=radius.mul(.53).max(edge.mul(.655))
  const {n,reach,weights,norm,moment}=focusKernel(mobile)
  function soften(src,axis){
    // Explicit levels keep both paths independent of derivatives across
    // the CoC boundary. The input and intermediate target have no mips.
    const read=uv=>src.sample(uv).level(0).rgb
    const centre=read(screenUV)
    const unit=axis.mul(pixel)
    const pair=d=>read(screenUV.add(d)).add(read(screenUV.sub(d)))
    const full=()=>{
      const d=unit.mul(sigma).mul(reach/n)
      let sum=centre
      for(let i=1;i<=n;i++)sum=sum.add(pair(d.mul(i)).mul(weights[i-1]))
      return sum.div(norm)
    }
    if(passes.post?.focus===false)return full()
    // All original taps within two pixels touch just five texels. On each
    // side the second texel gets sum(w * max(distance - 1, 0)); the first
    // moment fixes the remaining weights. One linear read at their centroid
    // therefore includes every tap, even for a moving, fractional CoC.
    return Fn(()=>{
      const result=vec3(0).toVar()
      const extent=sigma.mul(reach).toVar()
      If(extent.lessThanEqual(2),()=>{
        let outer=float(0)
        for(let i=Math.floor(n/2)+1;i<=n;i++){
          outer=outer.add(extent.mul(i/n).sub(1).max(0).mul(weights[i-1]))
        }
        const side=extent.mul(moment).sub(outer)
        const offset=outer.div(side.max(1e-8)).add(1)
        result.assign(centre.add(pair(unit.mul(offset)).sub(centre.mul(2)).mul(side.div(norm))))
      }).Else(()=>{result.assign(full())})
      return result
    })()
  }
  const across=rtt(vec4(soften(image,vec2(1,0)),1),null,null,{depthBuffer:false})
  across.name='Focus horizontal'
  // Cache once per presentation. A nested focus pass reads the scene
  // twice, while an editor may seek and redraw twice within one RAF.
  // Three keys these updates on a weak reference, distinct per node.
  let exposure=frame,blur=across
  frame.onReference(()=>exposure)
  across.onReference(()=>blur)
  const photo=soften(across,vec2(0,1))
  // Air scattering and the filament response already reach the lens.
  // Do not re-project an extra, spatially blurred copy of bright cloth.
  const surface=mask.sample(screenUV).level(.57)
  const depth=surface.b.mul(camera.far).div(surface.r.max(.003))
  const exposed=air?air.composite(photo,depth,surface.r):photo
  const vignette=screenUV.sub(vec2(.55,.48)).length()
  const luminance=exposed.mul(smoothstep(.22,.84,vignette).mul(-.105).add(1))
  const roll=luminance.sub(.595).max(0)
  // Fine, static dither breaks up 8-bit banding on the open ground.
  const seed=fract(dot(screenCoordinate.xy,vec2(.06711056,.00583715)))
  const tooth=fract(dot(screenCoordinate.yx,vec2(.032835,.15731)))
  const grainSize=atelier?smoothstep(.002,.54,luminance.g).mul(.0066).add(.0025):.010
  const grain=fract(seed.mul(52.982)).add(fract(tooth.mul(19.109))).sub(1).mul(grainSize)
  const print=atelier?printLight(luminance):luminance.max(0).min(.595).add(roll.div(roll.mul(2.519).add(1)))
  pipeline.outputNode=inspect?vec4(image.rgb,1):vec4(print.add(grain.mul(surface.r.oneMinus())),1)
  function prepare(lens){
    exposure={}
    blur={}
    passes.underlayer.focus.value=lens.focus
    passes.underlayer.magnification.value=lens.magnification??1
    spread.value=(lens.aperture??.5)*(renderer.getDrawingBufferSize(size).y/lens.screenHeight)
    passes.backWindow?.stop.update(lens)
    paper.update(lens)
  }
  // Both the film and the portable viewer submit the same ordered passes.
  // The output nodes here specify the lens, paper and participating medium.
  const optics={
    prepare, illumination:passes.backWindow, depth:passes.underlayer, air,
    backdrop:inspect ? {radiance:vec3(0),render:r=>paper.render?.(r)} : paper,
    lens:pipeline, linearTarget:frame.renderTarget
  }
  if(paper.targets)optics.surroundTargets={...paper.targets,air:air?.target}
  optics.dispose=()=>{
    if(scene.backgroundNode===background)scene.backgroundNode=null
    pipeline.dispose()
    across.dispose()
    frame.dispose()
    air?.dispose()
    paper.dispose?.()
  }
  return optics
}

export function createCameraPass(renderer,scene,camera,mobile,cloth,afterPass) {
  return fabricPasses({renderer,scene,camera},cloth,cameraOptics(renderer,scene,camera,mobile,cloth),afterPass)
}
