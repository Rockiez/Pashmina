import { stage,studyAssets } from './stage.js'
import { opticalSettings } from '../materials/cashmere/optics/config.js'
import { describe,disposeStage } from './optical-tools.js'
import { reliefPairs,reliefSettings,displayDelta } from './relief-pairs.js'
import { pairs as opticalPairs,viewNames,dyeNames,decimal,pairQuery } from './optical-pairs.js'
import { identify,project,align,readLinear,differences,strokeAt } from './optical-reader.js'
import { coupon,projectPlate } from './optical-plates.js'

const $=id=>document.getElementById(id)
const q=new URLSearchParams(location.search)
const relief=document.documentElement.dataset.study==='relief'||q.has('relief')
const pairs=relief?reliefPairs:opticalPairs
const compareDisplay=relief?displayDelta():null
if(relief){
  document.documentElement.dataset.study='relief'
  document.title='光影与绒面 · Pashmina'
  document.querySelector('.brand small').textContent='SURFACE STUDIES'
  $('topic').textContent='光影与绒面'
  $('proof').textContent='屏幕差值'
  $('track').textContent='线性亮度'
  const gains=$('gain')
  gains.replaceChildren()
  for(const n of [1,4,8,16,32,64])gains.add(new Option('×'+n,n))
}
$('caseCount').textContent=decimal(pairs.length)
const gl=q.get('renderer')==='webgl'||q.has('gl')
const mobile=q.has('mobile')||matchMedia('(pointer:coarse) and (max-width:800px)').matches
const asset=$('embedded-wind')?.textContent.trim()||'/wind.wasm'
const shared=q.get('textureCache')==='0'?null:studyAssets(asset,mobile)
const scenePage=$('embedded-wind')?'./Pashmina-hem.html':'/'
const option=(list,value,label)=>list.add(new Option(label,value))
const choice=(v,allowed,fallback)=>allowed.includes(v)?v:fallback
const spans=relief?[15,31,34,58,99,180]:[15,31,58,99,180]
const startSplit=()=>item.key==='wrinkles'?.61:.48
const isMacro=view=>['fly','local','edge'].includes(view)
const setState=(id,value)=>$(id).setAttribute('aria-pressed',String(!!value))
const nav=document.querySelector('nav'),cases=$('case')
const stages=[],split=[$('splitA'),$('splitB')],image=$('picture')
const delta=$('delta'),bar=$('bar'),timeline=$('timeline')
const chart=$('chart'),ctx=$('curve').getContext('2d')
let item,id,shot,mm,dye,w,h,t,playing,plate,smallLight=false,spatial=true
let trace=false,diff=false,portion=.48,spot=null,guide=[],run=0,raf=0,last=0
let busy=false,renderPending=false,acquire=false,strokes=[],pointer=null,layout=''
let requested=0
const precise=v=>v===0?'0':v<.001?v.toExponential(2):v.toFixed(4)
function slider(value){
  portion=Math.max(0,Math.min(1,value))
  image.style.setProperty('--seam',portion*100+'%')
  bar.setAttribute('aria-valuenow',String(Math.round(portion*100)))
}
function updateTime(){
  timeline.value=Math.round(t*60)
  timeline.style.setProperty('--progress',t/30*100+'%')
  $('time').textContent=t.toFixed(2).padStart(5,'0')+' / 30 s'
}
function flip(value){
  playing=!!value
  $('play').setAttribute('aria-label',playing?'暂停':'播放')
  $('play').querySelector('path').setAttribute('d',playing?'M6 4H10V20H6ZM14 4H18V20H14Z':'M6 4L20 12L6 20Z')
  last=0
  if(playing)queue()
}
function seek(value){
  flip(false)
  const before=t
  t=Math.min(30,Math.max(0,value))
  if(t<before||t-before>.25)guide=[]
  updateTime()
  queue()
  if(!timeline.matches(':active'))remember()
}
function populate(){
  pairs.forEach((e,i)=>{
    const num=decimal(i+1)
    option(cases,i+1,num+'   '+e.title)
    const b=document.createElement('button')
    b.innerHTML='<small>'+num+'</small>'+e.title
    b.onclick=()=>select(i+1)
    nav.appendChild(b)
  })
  for(const [v,name] of Object.entries(viewNames))option($('position'),v,name)
  for(const f of spans)option($('mm'),f,f+' mm')
  dyeNames.forEach((name,i)=>option($('colour'),i,name))
}
function select(number,init=false){
  id=(number-1+pairs.length)%pairs.length+1
  item=pairs[id-1]
  if(init&&q.has('gap'))smallLight=!!item.gap
  else smallLight=false
  spatial=!(init&&q.get('geometry')==='0')
  shot=init&&!item.angular?choice(q.get('view'),Object.keys(viewNames),item.view):item.view
  mm=init?choice(+q.get('mm'),spans,item.mm??15):item.mm??15
  dye=init&&q.has('dye')?choice(+q.get('dye'),[0,1,2],item.dye):item.dye
  t=init&&q.has('t')&&Number.isFinite(+q.get('t'))?Math.min(30,Math.max(0,+q.get('t'))):item.t
  cases.value=id
  ;[...nav.children].forEach((b,i)=>i===id-1?b.setAttribute('aria-current','true'):b.removeAttribute('aria-current'))
  const active=nav.children[id-1]
  if(relief && nav.clientHeight && (active.offsetTop<nav.scrollTop ||
     active.offsetTop+active.offsetHeight>nav.scrollTop+nav.clientHeight)){
    nav.scrollTop=active.offsetTop-(nav.clientHeight-active.offsetHeight)/2
  }
  $('page').textContent=decimal(id)
  $('title').textContent=item.title
  $('note').textContent=item.lead
  $('position').value=shot
  $('mm').value=mm
  $('colour').value=dye
  $('spatial').value=+spatial
  const gain=item.gain??(({3:512,4:8,5:8192,10:64,12:2048})[id]??8)
  $('gain').value=init?choice(+q.get('gain'),[...$('gain').options].map(o=>+o.value),gain):gain
  $('gap').hidden=!item.gap
  $('noiseLabel').hidden=(relief||id!==3)
  $('diskControls').hidden=!item.angular
  $('beam').value=init?choice(q.get('beam'),['24','4','8','0'],'4'):4
  $('dye').value=init?choice(q.get('absorption'),['0','5','15'],'5'):5
  $('detail').hidden=!(item.angular||(!relief&&id===3)||init&&q.has('controls'))
  setState('extra',!$('detail').hidden)
  diff=init&&q.has('difference')
  trace=init&&q.has('trace')&&!item.angular
  slider(init&&q.has('split')&&Number.isFinite(+q.get('split'))?+q.get('split'):startSplit())
  rebuild(init&&q.get('play')==='1')
}
function fail(e){
  last=0;playing=false;renderPending=false
  $('hint').textContent='无法打开这组实验 · '+e.message
  $('curtain').hidden=false
  console.error(e)
}
function size(){
  const rect=image.getBoundingClientRect()
  w=mobile?1152:1920
  h=Math.round(w*rect.height/rect.width)
  if(!h||!Number.isFinite(h))h=Math.round(w*9/16)
  if(w%32)throw Error('实验宽度必须是 32 像素的整数倍')
  delta.width=w;delta.height=h
}
function params(i){
  return pairQuery(item,i,(!relief&&id===3)?'geometry='+Number(spatial):'')
}
function remember(){
  if(!loading)stateURL(!!plate,playing)
}
function stateURL(isPlate,play=playing){
  if(location.protocol==='file:')return
  const p=new URLSearchParams({pair:decimal(id)})
  if(relief)p.set('relief',1)
  if(q.get('textureCache')==='0')p.set('textureCache','0')
  if(q.get('strain')==='js')p.set('strain','js')
  if(gl)p.set('renderer','webgl')
  if(mobile)p.set('mobile','1')
  if(!isPlate){
    if(Math.abs(t-item.t)>.00001)p.set('t',+t.toFixed(6))
    if(play)p.set('play',1)
    if(trace)p.set('trace',1)
    if((relief||id!==3)&&!$('detail').hidden)p.set('controls',1)
    p.set('view',shot)
    p.set('dye',dye)
    if(isMacro(shot))p.set('mm',mm)
    if(!relief&&id===3)p.set('geometry',+spatial)
  }
  if(Math.abs(portion-startSplit())>.0001)p.set('split',+portion.toFixed(4))
  if(diff){p.set('difference',1);p.set('gain',$('gain').value)}
  if(smallLight)p.set('gap','1')
  if(item.angular){
    p.set('beam',$('beam').value)
    p.set('absorption',$('dye').value)
  }
  if(location.search!=='?'+p)history.replaceState(null,'','?'+p)
}
function toolbar(){
  const flat=item.angular||smallLight
  image.classList.toggle('plate',flat)
  bar.setAttribute('aria-orientation',flat?'vertical':'horizontal')
  $('a').textContent='A   '+item.A
  $('b').textContent='B   '+item.B
  $('labels').hidden=bar.hidden=diff
  $('mm').disabled=!isMacro(shot)
  delta.hidden=!diff
  $('gain').hidden=!diff
  $('player').hidden=$('track').hidden=$('studio').hidden=flat
  $('gap').textContent=smallLight?'返回披肩':'窄光源'
  $('extra').hidden=smallLight
  if(flat)trace=false
  if(smallLight)$('detail').hidden=true
  setState('proof',diff);setState('gap',smallLight);setState('track',trace);setState('extra',!$('detail').hidden)
  chart.hidden=!trace
  $('target').hidden=true
  $('gesture').textContent=flat?'拖动中线对照':trace?'轻点布面重新选取纱线':'拖动中线对照 · 轻划布面触碰'
  if(diff)$('gesture').textContent=relief?'屏幕 RGB 绝对差 × '+$('gain').value+' · 景深与调色后':
    '线性 RGB 绝对差 × '+$('gain').value+' · 曝光前'
  $('status').textContent=''
  updateTime()
}
function changeURL(settings){
  const follow=isMacro(shot)?shot:'fly'
  const p=new URLSearchParams({sample:follow,mm:isMacro(shot)?mm:15,play:1,optics:'hybrid',
    color:['ivory','red','blue'][dye]})
  if(gl)p.set('renderer','webgl')
  $('home').firstChild.textContent=viewNames[follow]+'跟拍 '
  $('home').href=scenePage+'?'+p
  const fields=settings.map(a=>Array.from(a,([k,v])=>k+'='+v).join(' & '))
  $('conditions').textContent='A   '+fields[0]+'     /     B   '+fields[1]
}
function showPlate(){
  if(!plate)return
  const v=plate.description
  if(diff){
    projectPlate(delta,plate,'delta',+$('gain').value)
    $('status').textContent='MAE '+precise(plate.mae)+' · 峰值 '+precise(plate.peak)
  }else if(plate.gap){
    const [lo,hi]=v.peaks[1]
    $('status').textContent='中心响应   '+precise(lo)+'  /  '+precise(hi)
  }else{
    $('status').textContent='TV   R '+(v.difference.tv[0]*100).toFixed(1)+'%   T '+(v.difference.tv[1]*100).toFixed(1)+'%'
  }
}
async function build(ticket,autoplay){
  flip(false);cancelAnimationFrame(raf);raf=0
  const isPlate=item.angular||smallLight
  spot=null;guide=[];plate=null;strokes=[];acquire=trace
  pointer=null
  toolbar()
  $('curtain').hidden=false
  $('hint').textContent=isPlate?'正在积分光的方向':'正在展开两份织样'
  $('engine').textContent='正在载入'
  while(stages.length)await disposeStage(stages.pop())
  size()
  for(const pane of split)pane.replaceChildren(document.createElement('canvas'))
  const requests=[params(0),params(1)]
  stateURL(isPlate,autoplay)
  changeURL(requests)
  $('note').textContent=item.lead
  if(isPlate){
    plate=await coupon({gl,optics:opticalSettings(requests[1],true),gap:smallLight,
      index:+$('beam').value,sigmaA:+$('dye').value})
    if(ticket!==requested)return
    for(let i=0;i<2;i++){
      const canvas=split[i].firstChild
      canvas.width=w;canvas.height=h
      projectPlate(canvas,plate,i?'B':'A')
    }
    const v=plate.description
    if(smallLight)$('note').textContent='同一束光经过 20 微米方孔。左图用窄光源，右图用宽窗，各自的光源大小保持固定。拖动中线看中心亮度和扩散宽度。'
    else $('conditions').textContent=String(v.photons)+' 条光路   ·   σₐ '+v.sigmaA+' mm⁻¹   ·   直通 '+precise(v.flux.clear)+'   ·   h '+v.h.toFixed(4)
    $('engine').textContent=plate.limits.api+'  ·  '+(smallLight?'20 μm':'1 + 4 ASG')
    showPlate()
  }else{
    let msg
    for(let i=0;i<2;i++){
      const p=requests[i]
      const settings={optics:opticalSettings(p,true),wind:p.get('wind')!=='0',...reliefSettings(relief?item:null,p)}
      const s=await stage({canvas:split[i].firstChild,w,h,view:shot,gl,mobile,colour:dye,settings,asset,shared})
      stages.push(s)
      if(ticket!==requested)return
      if(s.lens.inspect)s.lens.inspect={...s.lens.inspect,mm}
      if(settings.optics.reason)msg=settings.optics.reason
      s.animate(t,null,undefined,{freeze:item.freeze,tuftsOnly:item.tuftsOnly})
      s.render()
    }
    const d=describe(stages[1])
    $('engine').textContent=d.api.api+'  ·  '+(isMacro(shot)?Math.round(d.span)+' mm':viewNames[shot])
    layout=w+' × '+h+'   '+dyeNames[dye]
    if(msg){
      if(relief && ['folds','softCreases','creases'].includes(item.key) &&
          stages.some(s=>!s.cloth.material.userData.creaseRelief)){
        $('a').textContent='A   基础织样'
        $('b').textContent='B   基础织样'
        $('note').textContent=msg+'。当前织样不支持短折痕，两边均未加载折痕，无法比较疏密。'
      }else if(item.table&&d.api.api==='WebGL 2'){
        $('a').textContent='A   图集回退'
        $('note').textContent=msg+'。两侧均使用图集，微小差值来自重复绘制。'
      }else $('note').textContent=msg
    }
    await draw(1/60)
    if(ticket!==requested)return
    if(autoplay)flip(true)
  }
  $('curtain').hidden=true
}
let loading=false,playNext=false
async function rebuild(autoplay=false){
  requested++;playNext=autoplay
  if(loading)return
  loading=true
  try{
    while(run<requested){
      run=requested
      while(busy)await new Promise(requestAnimationFrame)
      try{await build(run,playNext)}catch(e){if(requested===run)throw e}
    }
  }catch(e){fail(e)}finally{loading=false}
}
function graph(sample,point){
  const stamp=+t.toFixed(3)
  if(guide.length&&guide.at(-1).t===stamp)guide.pop()
  if(guide.length&&guide.at(-1).t>stamp)guide=[]
  guide.push({t:stamp,values:sample})
  if(guide.length>280)guide.shift()
  ctx.clearRect(0,0,584,112)
  const peak=Math.max(.08,...guide.flatMap(p=>p.values??[]))
  ctx.strokeStyle='#ffffff32';ctx.lineWidth=1
  for(const y of [10,57,104]){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(584,y);ctx.stroke()}
  for(let i=0;i<2;i++){
    ctx.strokeStyle=i?'#f1c27e':'#afdcee';ctx.lineWidth=2.6
    ctx.beginPath()
    let pen=false
    for(const [j,row] of guide.entries()){
      if(!row.values){pen=false;continue}
      const x=j*580/Math.max(70,guide.length-1),y=104-94*row.values[i]/peak
      if(pen)ctx.lineTo(x,y)
      else ctx.moveTo(x,y)
      pen=true
    }
    ctx.stroke()
  }
  const shown=point?.visible&&sample
  $('traceLabel').textContent=shown?'A  '+precise(sample[0])+'    B  '+precise(sample[1]):(spot?'遮挡或画外 · 留空':'轻点布面选取位置')
  $('target').hidden=!shown
  if(shown){
    $('target').style.left=point.x*100+'%'
    $('target').style.top=point.y*100+'%'
  }
}
async function draw(dt){
  const pending=strokes.splice(0)
  const rooms=stages.slice()
  const options={dt,freeze:item.freeze,tuftsOnly:item.tuftsOnly}
  // Resolve the gesture once on the visible pane, then give both
  // simulations the same material coordinate and physical drag.
  for(const p of pending){
    const i=!diff&&p.x>=portion?1:0
    strokeAt(rooms[i],p.x,p.y,p.dx*w,p.dy*h,dt,rooms[1-i])
  }
  for(const s of rooms){
    s.animate(t,null,undefined,options)
    s.render()
  }
  align(...rooms)
  if(trace&&acquire){
    spot=identify(rooms[0])||identify(rooms[0],.47,.53)||identify(rooms[0],.58,.42)
    acquire=false
  }
  const at=trace&&spot?project(rooms[0],spot):null
  const paired=at&&item.key==='wrinkles'?project(rooms[1],spot):at
  const visible=trace&&at?.visible&&paired?.visible
  const linearDifference=diff&&!relief
  let msg=layout
  if(diff&&relief){
    const value=compareDisplay(rooms,delta.getContext('2d'),+$('gain').value)
    msg='屏幕均差 '+precise(value.mean)+' / 255  ·  通道差 ≥ 3 的像素 '+(100*value.area).toFixed(2)+'%'
  }
  if(linearDifference||visible){
    const [a,b]=await Promise.all(rooms.map((s,i)=>readLinear(s,linearDifference?null:i?paired:at)))
    if(run!==requested)return
    if(linearDifference){
      const data=differences(a,b,delta.getContext('2d'),+$('gain').value)
      msg='MAE '+precise(data.mae)+' · 峰值 '+precise(data.peak)
    }
    if(visible)graph([a.sample(at),b.sample(paired)],at)
  }
  if(trace&&!visible)graph(null,null)
  if(trace&&spot&&!diff)msg='UV  '+spot.uv.map(x=>x.toFixed(5)).join('  ')+'   ·   Y 5×5'
  $('status').textContent=msg
}
async function frame(now){
  raf=0
  if(loading||plate||stages.length!==2||document.hidden)return
  if(busy){renderPending=true;return}
  renderPending=false;busy=true
  const elapsed=last?(now-last)/1000:0
  last=now
  if(playing){t=(t+elapsed)%30;updateTime()}
  try{await draw(Math.min(.05,Math.max(1/240,elapsed||1/60)))}
  catch(e){fail(e)}
  finally{busy=false}
  if(playing||renderPending||stages.some(s=>s.brush.active))queue()
}
function queue(){
  if(raf||plate)return
  raf=requestAnimationFrame(frame)
}
function resetTrace(){
  spot=null;guide=[];acquire=true;queue()
}
$('play').onclick=()=>{flip(!playing);remember()}
$('back').onclick=()=>seek(t-1/60)
$('forth').onclick=()=>seek(t+1/60)
$('prev').onclick=()=>select(id-1)
$('next').onclick=()=>select(id+1)
cases.onchange=()=>select(+cases.value)
timeline.onchange=remember
timeline.oninput=()=>seek(+timeline.value/60)
$('extra').onclick=()=>{
  $('detail').hidden=!$('detail').hidden
  setState('extra',!$('detail').hidden)
  remember()
}
$('gap').onclick=()=>{smallLight=!smallLight;diff=false;rebuild()}
$('proof').onclick=()=>{diff=!diff;toolbar();remember();if(plate)showPlate();else queue()}
$('track').onclick=()=>{trace=!trace;toolbar();resetTrace();remember()}
$('reAim').onclick=resetTrace
$('gain').onchange=()=>{toolbar();remember();if(plate)showPlate();else queue()}
$('position').onchange=()=>{shot=$('position').value;rebuild(playing)}
$('colour').onchange=()=>{dye=+$('colour').value;rebuild(playing)}
$('spatial').onchange=()=>{spatial=$('spatial').value==='1';rebuild(playing)}
$('beam').onchange=$('dye').onchange=()=>rebuild()
$('mm').onchange=()=>{
  mm=+$('mm').value
  if(loading){rebuild(playing);return}
  for(const s of stages)s.lens.inspect={...s.lens.inspect,mm}
  $('engine').textContent=stages[0].limits.api+'  ·  '+mm+' mm'
  changeURL([params(0),params(1)])
  stateURL(false)
  resetTrace()
}
function coords(e){
  const r=image.getBoundingClientRect()
  return {x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height}
}
image.onpointerdown=e=>{
  if(loading||!e.isPrimary||e.button!==0)return
  const {x,y}=coords(e)
  const divide=!diff&&(bar.contains(e.target)||plate||Math.abs(x-portion)<.022)
  if(!divide&&trace){
    spot=identify(stages[!diff&&x>=portion?1:0],x,y);acquire=false;guide=[];queue()
    return
  }
  image.setPointerCapture(e.pointerId)
  pointer={x,y,divide}
  if(divide)slider(plate?y:x)
}
image.onpointermove=e=>{
  if(!pointer||!e.isPrimary)return
  const {x,y}=coords(e)
  if(pointer.divide)slider(plate?y:x)
  else if(!plate){
    strokes.push({x,y,dx:x-pointer.x,dy:pointer.y-y})
    queue()
  }
  Object.assign(pointer,{x,y})
}
image.onlostpointercapture=()=>{if(pointer?.divide)remember();pointer=null}
bar.onkeydown=e=>{
  if(['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(e.key)){
    e.preventDefault();slider(portion+(['ArrowLeft','ArrowUp'].includes(e.key)?-.025:.025));remember()
  }
}
document.onkeydown=e=>{
  if(e.code==='Space'&&e.target===document.body&&!plate&&!loading){e.preventDefault();flip(!playing);remember()}
}
document.onvisibilitychange=()=>{last=0;if(!document.hidden)queue()}
let resize
window.onresize=()=>{
  clearTimeout(resize)
  resize=setTimeout(()=>{
    const r=image.getBoundingClientRect()
    if(Math.abs(r.width/r.height-w/h)>.008)rebuild(playing)
  },150)
}
populate()
const opening=relief?reliefPairs.findIndex(pair=>pair.key==='surround')+1:1
select(Math.min(pairs.length,Math.max(1,Math.round(+q.get('pair')||opening))),true)
