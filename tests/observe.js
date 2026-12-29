// Opt-in meter for the actual controls on the development server. Count
// presentations rather than rAF callbacks (the latter continue on pause).
export function observe(render,cloth,wind,brush){
  const out=document.createElement('output')
  out.style.cssText='position:absolute;z-index:8;bottom:12%;left:3%;background:#222c;color:#fff;font:12px/1.6 monospace;padding:6px;white-space:pre;pointer-events:none'
  out.setAttribute('aria-label','镜头实测')
  document.body.append(out)
  let paints=0,touches=0,span=0,miss=0,idle=0
  const target=cloth.position.clone()
  const timer=setInterval(()=>{
    out.textContent=[
      'renders '+paints+'  strokes '+touches+'  idle '+(idle===paints?'yes':'no'),
      'span '+span.toFixed(3)+' mm  aim '+miss.toFixed(5)+' px',
      'worker '+wind.hits+'  lit '+wind.lit+'  fallback '+wind.misses
    ].join('\n')
    idle=paints
  },250)
  window.addEventListener('pagehide',e=>{if(!e.persisted)clearInterval(timer)})
  return Object.assign(lens=>{
    render(lens)
    paints++
    if(brush.active)touches++
    const {camera,focus,screenHeight}=lens
    span=500*focus/camera.projectionMatrix.elements[0]
    miss=0
    if(lens.study===1){
      target.copy(lens.hem.anchor).applyMatrix4(cloth.matrixWorld).project(camera)
      miss=.5*screenHeight*Math.hypot(target.x*camera.aspect,target.y)
    }
  },{dispose:render.dispose})
}
