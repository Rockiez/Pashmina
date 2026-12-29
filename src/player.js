import { Color, PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu'
import defaultMotion from 'virtual:pashmina-motion'
import { opticalSettings, chooseOptics, rendererLimits } from './optics/config.js'
import { opticalAtlas } from './optics/optical-atlas.js'
import { preloadTextures, prepareTextures } from './texture-cache.js'
import { kaniDesign, kaniTexture } from './kani.js'
import { createSurface } from './surface.js'
import { createInput } from './input.js'
import { OPENINGS, DETAILS } from './lens.js'
import { advancePose, motionRate, poseAtTime, presentationTime, ShotBlend } from './timing.js'

const shots=['spiral','gust','detail']
function shotIndex(name){
  const index=shots.indexOf(name)
  if(index<0)throw new RangeError('shot must be spiral, gust or detail')
  return index
}
function finite(value,name){
  if(!Number.isFinite(value))throw new TypeError(name+' must be a finite number')
  return value
}
function hem(mm){
  if(finite(mm,'hem width')<15||mm>180)throw new RangeError('hem width must be 15 to 180 mm')
  return {...DETAILS[0].inspect,mm}
}
const mounted=new WeakSet()

async function loadMotion(source){
  const imports={env:{abort(){throw new Error('Wind simulation aborted')}}}
  if(source instanceof WebAssembly.Module)return {module:source,instance:new WebAssembly.Instance(source,imports)}
  const response=await fetch(source)
  if(!response.ok)throw Error('Could not load motion data (HTTP '+response.status+')')
  return WebAssembly.instantiate(await response.arrayBuffer(),imports)
}

// The demo passes optional hooks for its exposure-aware type and film cues.
// With no hooks the caller only needs a canvas. No selectors, routes or CSS.
export async function createPashmina(canvas,options={},host={}){
  if(!canvas?.getContext||!canvas?.getBoundingClientRect)throw new TypeError('Expected an HTML canvas')
  if(options.pattern&&(!options.pattern.width||!options.pattern.height||!options.pattern.getContext?.('2d')))
    throw new TypeError('pattern must be a nonempty 2D canvas')
  if(mounted.has(canvas))throw Error('Dispose the current Pashmina instance before reusing its canvas')
  const preset=shotIndex(options.shot??'spiral')
  const mobile=options.compact??((canvas.clientWidth||canvas.width)<=700)
  const nx=mobile?144:216,ny=mobile?72:104
  const motion=options.motion??defaultMotion
  const request=host.optics??opticalSettings()
  const initial=host.inspect??(options.hemMM==null?undefined:hem(options.hemMM))
  const shotsBlend=new ShotBlend(preset)
  const dye=new Color(options.color??0xffffff)
  const camera=new PerspectiveCamera(35,1,.1,32)
  const scene=new Scene()
  const renderer=new WebGPURenderer({
    canvas,antialias:true,alpha:true,powerPreference:'high-performance',forceWebGL:options.webgl===true
  })
  const events=new AbortController()
  const {signal}=events
  let surface,observer,disposed=false,started=false
  // On a bare <canvas>, CSS uses the backing store as its intrinsic size.
  // Give it a stable layout before changing the drawing-buffer resolution.
  const inherited=canvas.computedStyleMap?.()
  const intrinsic=['width','height'].every(k=>inherited?String(inherited.get(k))==='auto':
    !canvas.style[k]&&canvas[k]===canvas[k==='width'?'clientWidth':'clientHeight'])
  const original=intrinsic?{width:canvas.width,height:canvas.height}:null
  let last=0,nextPose,dirty=true
  let time=host.pose??OPENINGS[preset]
  let breeze=host.airTime
  const shortOnly=host.isolateTufts===true
  let paused=options.autoplay===false
  function resetClock(){last=0;nextPose=undefined}
  async function dispose(){
    if(disposed)return
    disposed=true
    events.abort()
    observer?.disconnect()
    try{
      if(renderer.hasInitialized())await renderer.setAnimationLoop(null)
      surface?.dispose()
    }finally{
      try{await renderer.dispose()}
      finally{
        if(original){
          for(const key of ['width','height']){
            canvas[key]=original[key]
            if(canvas.style[key]===original[key]+'px')canvas.style[key]=''
          }
        }
        mounted.delete(canvas)
      }
    }
  }
  mounted.add(canvas)
  try{
    const [wasm,,lookup]=await Promise.all([
      loadMotion(motion),renderer.init(),preloadTextures(mobile,request,options.cache!==false)
    ])
    const limits=rendererLimits(renderer)
    const compatible=limits.textures>=16&&(request.table!=='storage'||!!limits.storage)
    const motif=options.pattern?kaniTexture(options.pattern):kaniDesign(mobile)
    const prepared=compatible?await prepareTextures(motif,lookup):{status:'bypass'}
    const optics=chooseOptics(request,limits,prepared.atlas)
    const cache=optics.reason?{status:'bypass'}:prepared
    const settings={...host.surface,optics,cache:options.worker!==false,strain:options.strain}
    surface=createSurface({renderer,scene,camera,wasm,nx,ny,mobile,motif,settings,
      color:dye,image:cache.image,onView:host.onView})
    prepared.image=prepared.atlas=undefined
    const {cloth,wind,lens,coat,tint,brush,geo,pos,tassels,fibres,updateYarns}=surface
    const input=createInput(canvas,camera,surface,options.interactive!==false,signal)
    const render=host.observe?.(surface.render,cloth,wind,brush)??surface.render
    const active=()=>!!lens.inspect&&!lens.leaveStudy
    let write=cache.save?'pending':'none'
    const info={
      backend:limits.api,optics:optics.variant,textureSlots:limits.textures,
      cache:cache.status,get cacheWrite(){return write},
      get strain(){return coat.strainBackend},get fallbacks(){return coat.strainFallbacks}
    }
    function resize(width=canvas.clientWidth||canvas.width,height=canvas.clientHeight||canvas.height,
      ratio=options.pixelRatio??devicePixelRatio){
      if(disposed)return
      if(finite(width,'width')<=0||finite(height,'height')<=0||finite(ratio,'pixelRatio')<=0)
        throw new RangeError('width, height and pixelRatio must be positive')
      lens.resize(width,height)
      renderer.setPixelRatio(Math.min(ratio,2,Math.sqrt(3950000/(width*height))))
      renderer.setSize(width,height,false)
      dirty=true
    }
    if(original){
      canvas.style.width=original.width+'px'
      canvas.style.height=original.height+'px'
    }
    resize()
    if(options.autoResize!==false){
      const fit=()=>resize()
      window.addEventListener('resize',fit,{signal})
      observer=new ResizeObserver(entries=>{
        const {width,height}=entries[0].contentRect
        if(width&&height&&(width!==lens.screenHeight*camera.aspect||height!==lens.screenHeight))resize(width,height)
      })
      observer.observe(canvas)
    }
    document.addEventListener('visibilitychange',resetClock,{signal})
    function releaseAir(){
      if(breeze===undefined)return
      fibres.recouple(time,breeze,shortOnly)
      breeze=undefined
    }
    function setZoom(value){
      lens.to(finite(value,'zoom'))
      if(!active())releaseAir()
      dirty=true
    }
    const player={
      info,
      get playing(){return !paused&&!disposed},
      get time(){return presentationTime(time)},
      get shot(){return shots[shotsBlend.shot]},
      get view(){return lens.view},
      get tracking(){return active()},
      get airOnly(){return breeze!==undefined},
      play(){if(paused)resetClock();paused=false},
      pause(){paused=true;resetClock()},
      seek(seconds){time=poseAtTime(finite(seconds,'seconds'));resetClock();dirty=true},
      setShot(name){
        const index=shotIndex(name)
        if(index===shotsBlend.shot)return
        releaseAir()
        lens.releaseStudy()
        shotsBlend.to(index)
        dirty=true
      },
      setColor(value){dye.set(value);dirty=true},
      trackHem(mm){
        if(breeze!==undefined)releaseAir()
        else lens.track(mm==null?initial??DETAILS[0].inspect:hem(mm))
        dirty=true
      },
      releaseHem(){releaseAir();lens.releaseStudy();dirty=true},
      stroke:input.stroke,setZoom,resize,dispose
    }
    if(initial||host.zoom!=null){
      lens.inspect=initial
      lens.to(host.zoom??2.65)
      lens.zoom=lens.aim
    }
    const onFrame=host.setup?.({player,camera,renderer,lens,cloth,nx,ny,optics})
    let following=active()
    function tick(now){
      const elapsed=last===0?0:(now-last)*.001
      const dt=Math.min(.05,elapsed)
      last=now
      if(disposed||document.hidden||host.suspended?.()){nextPose=undefined;return}
      if(paused)nextPose=undefined
      const changing=shotsBlend.moving||lens.moving||!dye.equals(tint.value)
      if(following!==active()){
        following=active()
        if(!following)releaseAir()
        host.onTracking?.()
      }
      input.apply(dt)
      if(paused&&!dirty&&!changing&&!brush.active)return
      if(!paused&&breeze!==undefined){
        nextPose=undefined
        breeze=advancePose(breeze,elapsed)
        if(!dirty&&!changing&&!brush.active){
          if(shortOnly)fibres.tuftBreeze(breeze)
          else fibres.breeze(breeze)
          render(lens)
          return
        }
      }else if(!paused){
        // Present the last frame boundary while the worker solves the next.
        time=nextPose??advancePose(time,elapsed)
        nextPose=elapsed>0?advancePose(time,elapsed):undefined
      }
      shotsBlend.advance(dt,paused?1:motionRate(time))
      const {flight,detail}=shotsBlend
      tint.value.lerp(dye,1-Math.exp(-4.5*dt))
      if(Math.abs(dye.r-tint.value.r)+Math.abs(dye.g-tint.value.g)+Math.abs(dye.b-tint.value.b)<.0005)
        tint.value.copy(dye)
      if(nextPose!==undefined&&!shotsBlend.moving)wind.prepare(nextPose,flight,detail,lens,brush.active)
      const cue=wind.read(time,flight,detail)
      lens.compose(dt,cue,flight,detail)
      const touched=brush.active
      if(touched){
        brush.apply(dt,pos)
        geo.attributes.contact.needsUpdate=true
      }
      wind.surface(touched)
      tassels(cue,tint.value)
      fibres(tint.value,shortOnly?time:breeze??time,lens,breeze!==undefined)
      if(shortOnly&&breeze!==undefined)fibres.tuftBreeze(breeze)
      updateYarns?.(lens)
      render(lens)
      onFrame?.(now,tint.value,dirty||(paused&&!brush.active))
      dirty=false
      if(!started){
        started=true
        last=0
        host.ready?.(player)
        if(cache.save){
          const save=cache.save
          cache.save=undefined
          const submitted=renderer.backend.device?.queue.onSubmittedWorkDone()??Promise.resolve()
          submitted.then(()=>save(opticalAtlas()),()=>'error')
            .then(status=>{write=status;host.cacheWrite?.(status)})
        }
      }
    }
    // Report initialization failures to the caller, including the first draw.
    await new Promise((resolve,reject)=>{
      renderer.setAnimationLoop(now=>{
        if(started){tick(now);return}
        try{tick(now);if(started)resolve()}
        catch(error){reject(error)}
      }).catch(reject)
    })
    return player
  }catch(error){
    try{await dispose()}catch(cleanup){console.warn('Pashmina cleanup failed',cleanup)}
    throw error
  }
}
