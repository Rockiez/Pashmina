import * as T from 'three/webgpu'
import { kaniDesign,kaniTexture } from '../src/kani.js'
import { studyImages } from '../src/texture-images.js'
import { createShellPicker } from '../src/pick.js'
import { chooseOptics, rendererLimits } from '../src/optics/config.js'
import { OPENINGS, DETAILS } from '../src/lens.js'
import { poseAtTime, presentationTime } from '../src/timing.js'
import { createSurface } from '../src/surface.js'
// A comparison document has one immutable pattern, grid preset and wind
// program. Each pane instantiates its own simulation, material and textures.
export function studyAssets(asset,mobile){
  let module,canvas
  return {
    image:studyImages(),
    async wind(imports){
      module??=await fetch(asset).then(r=>r.arrayBuffer()).then(data=>WebAssembly.compile(data))
      return {module,instance:new WebAssembly.Instance(module,imports)}
    },
    motif(){
      if(canvas)return kaniTexture(canvas)
      const initial=kaniDesign(mobile)
      canvas=initial.image
      return initial
    }
  }
}

export async function stage({canvas,w,h,gl,mobile,view,colour,settings={},afterPass,asset='/wind.wasm',shared}){
  const nx=mobile?144:216,ny=mobile?72:104
  const scene=new T.Scene()
  const camera=new T.PerspectiveCamera(35,1,.1,32)
  const renderer=new T.WebGPURenderer({canvas,antialias:true,alpha:true,powerPreference:'high-performance',forceWebGL:gl})
  const imports={env:{abort(){throw Error('Wind simulation aborted')}}}
  const [wasm]=await Promise.all([
    shared?shared.wind(imports):fetch(asset).then(r=>r.arrayBuffer()).then(data=>WebAssembly.instantiate(data,imports)),
    renderer.init()
  ])
  const limits=rendererLimits(renderer)
  if(settings.optics){
    settings.optics=chooseOptics(settings.optics,limits)
    // The CPU and unstreamed shell probes cannot draw atlas-bound tips.
    if(settings.round===false||settings.stream===false||settings.gpu===false)settings.optics.pileTips=false
  }
  renderer.frameAutoUpdate=false
  renderer.setPixelRatio(1)
  renderer.setSize(w,h,false)

  const motif=shared?shared.motif():kaniDesign(mobile)
  const surface=createSurface({renderer,scene,camera,wasm,nx,ny,mobile,motif,afterPass,
    image:shared?.image,color:[0xffffff,0xa4513f,0x495f6f][colour]??0xffffff,
    settings:{strain:new URLSearchParams(location.search).get('strain'),...settings}})
  const {api,brush,tint,address,pos,geo,cloth,wind,lens,render,tassels,fibres,updateYarns}=surface
  const sample=DETAILS.find(({name})=>name===view)
  const mode=sample?.mode??(view==='red'?1:view==='blue'?2:0)
  const flight=+(mode===1),detail=+(mode===2)
  const start=presentationTime(sample?.time??OPENINGS[mode])
  lens.resize(w,h)
  lens.inspect=sample?.inspect
  lens.to(sample?.zoom??(view==='wide'?.4:1))
  lens.zoom=lens.aim
  let pick
  function contact(u,v){
    if(!pick)pick=createShellPicker(cloth)
    const caster=new T.Raycaster()
    caster.setFromCamera(new T.Vector2(u*2-1,1-v*2),camera)
    return pick(caster)
  }
  function animate(seconds,record,next,control){
    const dt=control?.dt??1/60
    renderer.updateFrame(dt)
    const time=poseAtTime(start+(control?.freeze??seconds))
    if(next!==undefined)wind.prepare(poseAtTime(start+(control?.freeze??next)),flight,detail,lens,brush.active)
    const cue=wind.read(time,flight,detail)
    record?.('drape')
    lens.compose(dt,cue,flight,detail)
    if(control?.focusMM)lens.focus+=control.focusMM/250
    if(settings.wrinkles===false){
      // Both panes track the fully deformed hem with identical cameras.
      // Only the rendered cloth and its dependent fields are recomputed.
      api.shapeWithoutWrinkles(address,nx,ny,time,flight,detail)
      wind.cached=null
    }
    const touched=brush.active
    if(touched){
      brush.apply(dt,pos)
      geo.attributes.contact.needsUpdate=true
    }
    wind.surface(touched,record)
    tassels(cue,tint.value)
    record?.('fringe')
    const isolated=control?.freeze!==undefined
    const airTime=isolated?poseAtTime(start+seconds):time
    fibres(tint.value,control?.tuftsOnly?time:airTime,lens,isolated)
    if(isolated&&control.tuftsOnly)fibres.tuftBreeze?.(airTime)
    record?.('nap')
    updateYarns?.(lens)
    record?.('selvedge')
  }
  return {limits,dispose:surface.dispose,contact,wind,brush,updateYarns,scene,camera,start,animate,render:Object.assign(()=>render(lens),render),renderer,lens,cloth,fibres,tint,nx,ny}
}
