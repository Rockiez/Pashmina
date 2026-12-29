import { Raycaster, Vector2 } from 'three/webgpu'
import { createShellPicker } from './pick.js'

// Pointer coordinates are local to the canvas. A stroke follows the
// currently visible side of the shell, including the rounded binding.
export function createInput(canvas,camera,{brush,lens,cloth},interactive,signal){
  const ray=new Raycaster(),mouse=new Vector2()
  const pick=createShellPicker(cloth)
  const points=new Map()
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  let previous,gap,swipe

  function stroke(u,v,dx,dy,pressed=false){
    const rect=canvas.getBoundingClientRect()
    if(!rect.width||!rect.height)return
    const same=swipe?.pressed===pressed
    swipe={u,v,dx:dx+(same?swipe.dx:0),dy:dy+(same?swipe.dy:0),pressed}
  }
  function apply(dt){
    if(!swipe||dt<=0)return
    const {u,v,dx,dy,pressed}=swipe
    swipe=undefined
    ray.setFromCamera(mouse.set(u*2-1,1-v*2),camera)
    const hit=pick(ray)
    if(!hit)return
    const unit=lens.unitsPerPixel(hit.point.z)
    brush.stroke(hit,dx*unit,dy*unit,pressed,dt)
  }
  function distance(){
    const [a,b]=points.values()
    return Math.max(1,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY))
  }
  const on=(name,listener,options)=>canvas.addEventListener(name,listener,{signal,...options})
  if(interactive){
    on('pointerdown',e=>{
      if(e.button!==0)return
      canvas.setPointerCapture(e.pointerId)
      points.set(e.pointerId,e)
      swipe=null
      if(points.size>=2){
        previous=null
        gap=distance()
        return
      }
      previous=e
    })
    on('pointermove',e=>{
      if(points.has(e.pointerId))points.set(e.pointerId,e)
      if(points.size>=2){
        const d=distance()
        lens.magnify(d/gap)
        gap=d
        return
      }
      if(previous&&previous.pointerId===e.pointerId&&(!reduced.matches||points.has(e.pointerId))){
        const dx=e.clientX-previous.clientX,dy=previous.clientY-e.clientY
        if(dx||dy){
          const r=canvas.getBoundingClientRect()
          stroke((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,dx,dy,points.has(e.pointerId))
        }
      }
      previous=e
    })
    for(const type of ['pointercancel','pointerup','lostpointercapture']){
      on(type,e=>{points.delete(e.pointerId);previous=null})
    }
    on('pointerleave',()=>{previous=null})
    on('wheel',e=>{
      e.preventDefault()
      lens.magnify(Math.exp(-e.deltaY*.00118))
    },{passive:false})
  }
  return {stroke,apply}
}
