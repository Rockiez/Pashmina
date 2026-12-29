import { createFabric } from '../engine/index.js'
import { shawlDesign } from '../src/shawl-design.js'
import { opticalSettings } from '../materials/cashmere/optics/config.js'
import { OPENINGS, DETAILS } from '../src/lens.js'
import { poseAtTime, presentationTime } from '../src/timing.js'
import { createPicker } from '../src/pick.js'
import { createInk } from './ink.js'
import { legend } from './legend.js'

const el = id => document.getElementById(id)
const stage = el('stage')
const mobile = matchMedia('(max-width:700px)').matches
const nx = mobile ? 144 : 216, ny = mobile ? 72 : 104
const params = new URLSearchParams(location.search)
const opening=document.documentElement.dataset.opening
if((opening==='hem'||opening==='tufts')&&!['film','shot','sample'].some(key=>params.has(key))){
  params.set('sample',opening==='tufts'?'tufts':'fly')
  if(document.documentElement.dataset.field&&!params.has('mm'))params.set('mm',document.documentElement.dataset.field)
  if(!params.has('play'))params.set('play','1')
}
// A film frame and a still plate have different camera distances.
// Preserve both the time and the lens on the way back to the real mesh.
const film=params.get('film'), frame=Number(params.get('frame'))
const validFrame=params.has('frame') && Number.isInteger(frame) && frame>=0 && frame<900
// Reference reels can follow the same camera at a different field width.
const follow=(name,source,mm=source.inspect.mm)=>({...source,name,start:presentationTime(source.time),inspect:{...source.inspect,mm}})
const films=[
  follow('hem',DETAILS[0]),follow('post',DETAILS[0]),
  follow('wind',DETAILS[0],15),follow('pom',DETAILS[2],31),
  {name:'beam',color:0,mode:0,zoom:1,start:presentationTime(OPENINGS[0])},
  {name:'shade',color:0,mode:0,zoom:1},
  {name:'red',color:1,mode:1,zoom:1},
  {name:'ivory',color:0,mode:2,zoom:1.25},
  {name:'blue',color:2,mode:2,zoom:1}
]
const reel=validFrame && films.find(s=>s.name===film)
const sample=reel ? {...reel,time:poseAtTime((reel.start??0)+frame/30)} : [
  // Inspect the open ground on the returning fold, then resume the same shot.
  {name:'fleece',color:0,mode:0,time:poseAtTime(presentationTime(OPENINGS[0])+22.65),zoom:1.74},
  {name:'ivory',color:0,mode:2,time:3.98,zoom:1.25},
  {name:'red',color:1,mode:1,time:8.75,zoom:1},
  {name:'blue',color:2,mode:2,time:7.40,zoom:1.18},
  {name:'nap',color:2,mode:2,time:7.40,zoom:2.65},
  // Hold the same edge as the backlit macro at frame 1155. Advance air
  // alone until the visitor resumes tracking from that exact pose.
  {...DETAILS[0],name:'tufts',color:0,time:poseAtTime(presentationTime(DETAILS[0].time)+19.25),
    inspect:{...DETAILS[0].inspect,mm:15}},
  ...DETAILS.map(d=>({...d}))
].find(s=>s.name===params.get('sample'))
const field=Number(params.get('mm'))
if(sample?.inspect && !reel && field>=15 && field<=180)sample.inspect={...sample.inspect,mm:field}
const shot=Number(params.get('shot'))-1
const preset=sample?.mode ?? (OPENINGS[shot]!==undefined ? shot : 0)
const held=validFrame && OPENINGS[shot]!==undefined
const modes=['回旋','临风','入微']
const shots=['spiral','gust','detail']
const colors=[0xffffff,0xa4513f,0x495f6f]
const selected=['ivory','red','blue'].indexOf(params.get('color'))
const colour=selected>=0?selected:sample?.color??0
const reduceMotion=matchMedia('(prefers-reduced-motion:reduce)')
const dialog=document.querySelector('dialog')
const shortOnly=sample?.name==='tufts'
const pose=sample?.time??(held?frame/60:OPENINGS[preset])
const enabled=name=>params.get(name)!=='0'
const autoplay=(!sample&&!held||params.get('play')==='1')&&!reduceMotion.matches

function showView(view){
  const wide=view==='wide'
  const btn=el('frame')
  const label=wide?'特写':'全幅'
  btn.classList.toggle('wide',wide)
  btn.querySelector('span').textContent=label
  btn.title='查看'+label
  btn.setAttribute('aria-label',btn.title)
  el('folio').dataset.view=view
}

function macroUI(player){
  const macro=el('macro')
  const active=player.tracking
  const text=player.airOnly?'结束绒毛观察，跟拍卷边':active?'退出卷边跟拍':'微距跟拍卷边'
  macro.title=text
  macro.setAttribute('aria-label',text)
  macro.setAttribute('aria-pressed',String(active))
  macro.querySelector('span').textContent=player.airOnly?'跟拍':active?'退出':'微距'
}

function controls(player){
  let plate=sample?.name==='nap'
  const toggle=el('toggle')
  function playUI(){
    const label=player.playing?'暂停':'播放'
    toggle.title=label
    toggle.setAttribute('aria-label',label)
    toggle.querySelector('path').setAttribute('d',player.playing?'M8 5V19M16 5V19':'M7 5L18 12L7 19Z')
  }
  el('macro').onclick=()=>{
    plate=false
    if(player.airOnly){
      player.trackHem()
      if(!reduceMotion.matches)player.play()
      playUI()
    }else if(player.tracking)player.releaseHem()
    else player.trackHem()
    macroUI(player)
  }
  function frameTo(zoom){
    plate=false
    player.setZoom(zoom)
    macroUI(player)
  }
  stage.ondblclick=()=>frameTo(1)
  el('frame').onclick=()=>frameTo(player.view==='wide'?1:.4)
  function change(delta){
    const index=(shots.indexOf(player.shot)+delta+shots.length)%shots.length
    if(delta){
      plate=false
      player.setShot(shots[index])
      macroUI(player)
    }
    el('number').textContent='0'+(index+1)
    const heading=el('name'),title=modes[index]
    heading.setAttribute('aria-label',title)
    Array.from(heading.children).forEach((letter,i)=>letter.textContent=title[i])
    if(delta&&!reduceMotion.matches)heading.animate([{opacity:.15},{opacity:1}],{duration:750})
  }
  el('next').onclick=()=>change(1)
  el('previous').onclick=()=>change(-1)
  reduceMotion.addEventListener('change',e=>{
    if(e.matches)player.pause()
    else player.play()
    playUI()
  })
  toggle.onclick=()=>{
    if(player.playing)player.pause()
    else player.play()
    if(player.playing&&plate&&!player.tracking)player.trackHem()
    plate=false
    playUI()
    macroUI(player)
  }
  el('about').onclick=()=>dialog.showModal()
  el('close').onclick=()=>dialog.close()
  dialog.onclick=e=>{
    const r=dialog.getBoundingClientRect()
    if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) dialog.close()
  }
  window.addEventListener('keydown',e=>{
    if(dialog.open) return
    if(e.code==='ArrowRight') change(1)
    if(e.code==='ArrowLeft') change(-1)
    if(e.code==='Space' && !e.target.closest('button')){e.preventDefault();el('toggle').click()}
  })
  const full=el('full')
  if(!document.fullscreenEnabled) full.style.display='none'
  full.onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
  document.onfullscreenchange=()=>{
    full.title=document.fullscreenElement?'退出全屏':'全屏'
    full.setAttribute('aria-label',full.title)
  }
  const swatches=document.querySelectorAll('.swatches button')
  swatches.forEach((btn,i)=>{
    btn.onclick=()=>{
      player.setColor(colors[i])
      el('dye').textContent=btn.title
      swatches.forEach(b=>b.setAttribute('aria-pressed',String(b===btn)))
    }
  })
  change(0)
  swatches[colour].click()
  if(plate&&player.playing){player.trackHem();plate=false}
  playUI()
  macroUI(player)
}

async function start(){
  const observe=import.meta.env.DEV&&params.has('meter')?(await import('../tests/observe.js')).observe:undefined
  let current
  const player=await createFabric(stage,shawlDesign({
    motion:el('embedded-wind')?.textContent||undefined,
    compact:mobile,shot:shots[preset],color:colors[colour],autoplay,
    webgl:params.get('renderer')==='webgl',worker:enabled('worker'),
    cache:enabled('textureCache'),strain:params.get('strain')
  },{
    observe,optics:opticalSettings(params),
    surface:{
      underfur:enabled('down'),brim:enabled('brim'),micro:enabled('micro'),
      pom:enabled('pom'),scatter:enabled('scatter'),round:enabled('round'),
      stream:enabled('stream'),wind:enabled('wind'),selvedge:enabled('selvedge')
    },
    pose:reel?.name==='wind'?DETAILS[0].time:pose,
    airTime:reel?.name==='wind'||shortOnly?pose:undefined,
    isolateTufts:shortOnly,inspect:sample?.inspect,zoom:sample?.zoom,
    onView:showView,onTracking:()=>macroUI(current),
    suspended:()=>dialog.open,
    setup({player,camera,renderer,lens,cloth,nx,ny,optics}){
      current=player
      const {info}=player
      const data=document.body.dataset
      data.textureCache=info.cache
      data.textureWrite=info.cacheWrite
      data.optics=info.optics
      data.api=info.backend
      data.textureSlots=info.textureSlots
      legend(optics)
      if(params.get('perf')==='1')window.paperPerformance={
        get strain(){return info.strain},
        get fallbacks(){return info.fallbacks}
      }
      el('engine').textContent='Three.js  ·  '+info.backend+'  ·  WebAssembly  ·  '+info.optics
      controls(player)
      return createInk(camera,createPicker(cloth,nx,ny),optics.atelier?lens:null,renderer)
    },
    ready({info}){
      document.body.dataset.strain=info.strain
      document.body.classList.add('ready')
    },
    cacheWrite(status){document.body.dataset.textureWrite=status}
  }))
  window.addEventListener('pagehide',e=>{if(!e.persisted)player.dispose()})
}
start().catch(error=>{
  console.error(error)
  el('loading').textContent='无法启动画面，请检查浏览器的图形加速设置'
})
