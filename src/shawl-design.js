import { Color } from 'three/webgpu'
import { finite } from '../engine/runtime.js'
import { loomSize } from './loom.js'
import { loadWovenMotion } from './motion-source.js'
import { opticalSettings, chooseOptics, rendererLimits } from '../materials/cashmere/optics/config.js'
import { opticalAtlas } from '../materials/cashmere/optics/optical-atlas.js'
import { preloadTextures, prepareTextures } from './texture-cache.js'
import { kaniDesign, kaniTexture } from './kani.js'
import { wovenRecipe } from './surface.js'
import { createInput } from './input.js'
import { OPENINGS, DETAILS } from './lens.js'
import { advancePose, motionRate, poseAtTime, presentationTime, ShotBlend } from './timing.js'

const shots=['spiral','gust','detail']
function shotIndex(name){
  const index=shots.indexOf(name)
  if(index<0)throw new RangeError('shot must be spiral, gust or detail')
  return index
}
function hem(mm){
  if(finite(mm,'hem width')<15||mm>180)throw new RangeError('hem width must be 15 to 180 mm')
  return {...DETAILS[0].inspect,mm}
}

// This asset describes its weave, motion, lens and timed cues. Scene and
// draw submission belong to the same createFabric used for imported meshes.
export function shawlDesign(options={},host={}) {
  return {...options, design: canvas=>describe(canvas,options,host)}
}

function describe(canvas,options,host){
  if(options.pattern&&(!options.pattern.width||!options.pattern.height||!options.pattern.getContext?.('2d')))
    throw new TypeError('pattern must be a nonempty 2D canvas')
  const preset=shotIndex(options.shot??'spiral')
  const mobile=options.compact??((canvas.clientWidth||canvas.width)<=700)
  const [nx,ny]=loomSize(mobile)
  const request=host.optics??opticalSettings()
  const initial=host.inspect??(options.hemMM==null?undefined:hem(options.hemMM))
  const shotsBlend=new ShotBlend(preset)
  const dye=new Color(options.color??0xffffff)
  let limits,cache,optics
  async function prepare({renderer}){
    const [wasm,,lookup]=await Promise.all([
      loadWovenMotion(options.motion),renderer.init(),preloadTextures(mobile,request,options.cache!==false)
    ])
    limits=rendererLimits(renderer)
    const compatible=limits.textures>=16&&(request.table!=='storage'||!!limits.storage)
    const motif=options.pattern?kaniTexture(options.pattern):kaniDesign(mobile)
    const prepared=compatible?await prepareTextures(motif,lookup):{status:'bypass'}
    optics=chooseOptics(request,limits,prepared.atlas)
    cache=optics.reason?{status:'bypass'}:prepared
    const settings={...host.surface,optics,cache:options.worker!==false,strain:options.strain}
    const recipe=wovenRecipe({wasm,nx,ny,mobile,motif,settings,color:dye,
      image:cache.image,onView:host.onView})
    prepared.image=prepared.atlas=undefined
    return recipe
  }
  function controls({camera,renderer,signal,resize,dispose},surface){
    let last=0,nextPose,dirty=true
    let time=host.pose??OPENINGS[preset]
    let breeze=host.airTime
    const shortOnly=host.isolateTufts===true
    let paused=options.autoplay===false
    function resetClock(){last=0;nextPose=undefined}
    const {cloth,wind,lens,coat,tint,brush,fibres}=surface
    const input=createInput(canvas,camera,surface,options.interactive!==false,signal)
    if(host.observe)surface.render=Object.assign(host.observe(surface.render,cloth,wind,brush),surface.render)
    const active=()=>!!lens.inspect&&!lens.leaveStudy
    let write=cache.save?'pending':'none'
    const info={
      backend:limits.api,optics:optics.variant,textureSlots:limits.textures,
      cache:cache.status,get cacheWrite(){return write},
      get strain(){return coat.strainBackend},get fallbacks(){return coat.strainFallbacks}
    }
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
      get playing(){return !paused&&!signal.aborted},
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
    let onFrame
    let following=active()
    function advance(now){
      const elapsed=last===0?0:(now-last)*.001
      const dt=Math.min(.05,elapsed)
      last=now
      if(signal.aborted||document.hidden||host.suspended?.()){nextPose=undefined;return}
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
          return {breeze,shortOnly}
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
      return {pose:{time,dt,flight,detail,tint:tint.value,airTime:breeze,shortOnly}}
    }
    function presented(now,frame){
      if(!frame.pose)return
      onFrame?.(now,tint.value,dirty||(paused&&!brush.active))
      dirty=false
    }
    return {
      player,resetClock,advance,presented,
      resize(width,height){lens.resize(width,height);dirty=true},
      start(){onFrame=host.setup?.({player,camera,renderer,lens,cloth,nx,ny,optics})},
      ready(){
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
  }
  return {projection:[35,1,.1,32], prepare, controls}
}
