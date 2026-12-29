import { Raycaster, Vector2, Vector4 } from 'three/webgpu'
import { wallLight, wallProjection } from '../materials/cashmere/optics/surround.js'

// Sample a few texels of the presented photograph, including the light
// in front of the wall. The camera can move through a shaft even when
// neither the dye nor the estimated wall colour changed. No frame waits
// for this copy. The conventional picker below remains the WebGL path.
function photoMeter(renderer,labels){
  const device=renderer?.backend.device
  if(!device)return
  const context=renderer.domElement.getContext('webgpu')
  const config=context.getConfiguration?.()
  if(!(config?.usage&GPUTextureUsage.COPY_SRC) ||
     !['bgra8unorm','rgba8unorm'].includes(config.format))return
  const red=config.format==='bgra8unorm'?2:0
  const side=5,row=256,pitch=side*row
  const buffer=device.createBuffer({size:pitch*labels.length,
    usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
  const linear=Float32Array.from({length:256},(_,i)=>
    i<11 ? i/(255*12.92) : ((i/255+.055)/1.055)**2.4)
  let failed=false
  return bounds=>{
    if(failed)return false
    if(buffer.mapState!=='unmapped')return true
    const texture=context.getCurrentTexture()
    if(texture.width<side||texture.height<side)return false
    const start=(p,s)=>Math.min(s-side,Math.max(0,Math.round(p*s)-2))
    const encoder=device.createCommandEncoder()
    const active=[]
    for(let i=0;i<bounds.length;i++){
      const rect=bounds[i]
      if(!rect?.width||!rect.height)continue
      const x=start((rect.left+rect.width*.5)/innerWidth,texture.width)
      const y=start((rect.top+rect.height*.5)/innerHeight,texture.height)
      encoder.copyTextureToBuffer({texture,origin:[x,y]},
        {buffer,offset:i*pitch,bytesPerRow:row},[side,side])
      active.push(i)
    }
    device.queue.submit([encoder.finish()])
    buffer.mapAsync(GPUMapMode.READ).then(()=>{
      const bytes=new Uint8Array(buffer.getMappedRange())
      for(const i of active){
        let sum=0
        for(let y=0;y<side;y++)for(let x=0;x<side;x++){
          const k=i*pitch+y*row+x*4
          sum+=.2126*linear[bytes[k+red]]+.7152*linear[bytes[k+1]]+.0722*linear[bytes[k+2-red]]
        }
        const classes=labels[i].classList
        classes.toggle('on-dye',sum/(side*side)<(classes.contains('on-dye') ? .197 : .155))
      }
      buffer.unmap()
    },()=>{failed=true})
    return true
  }
}

// A returning hem often crosses just part of the vertical inscription.
// Meter each character independently. Keep the title's nodes across shots.
export function createInk(camera,pick,lens=null,renderer=null){
  const note=document.querySelector('.colophon > span')
  note.replaceChildren(...Array.from(note.textContent,letter=>{
    const span=document.createElement('span')
    span.textContent=letter
    return span
  }))
  const labels=[...document.querySelectorAll(
    '.brand, nav button > *, h1 > span, .colophon span > span, .seal, .sequence > *, #dye'
  )]
  const mouse=new Vector2(),ray=new Raycaster()
  const plane=new Vector4()
  let meter
  const hiddenInDetail=labels.map(label=>!!label.closest('.inscription'))
  let previous=-Infinity,wasDark=false
  return (now,dye,settled)=>{
    if(!settled && now-previous<65)return
    previous=now
    const dark=dye.g<.36
    if(!lens && !dark && !wasDark)return
    wasDark=dark
    const bounds=labels.map((node,i)=>lens?.view==='detail' && hiddenInDetail[i]
      ? null : node.getBoundingClientRect())
    // Three configures the WebGPU canvas on its first draw.
    if(meter===undefined)meter=(lens&&photoMeter(renderer,labels))||null
    if(meter?.(bounds))return
    if(lens)wallProjection(lens,plane)
    for(let i=0;i<labels.length;i++){
      if(!bounds[i])continue
      const {left,top,width,height}=bounds[i]
      if(!width||!height)continue
      mouse.set((2*left+width)/innerWidth-1,1-(2*top+height)/innerHeight)
      let pale=false
      if(lens){
        // Meter the same sweep without a synchronous GPU readback. A
        // little hysteresis keeps type quiet while the camera drifts.
        const [r,g,b]=wallLight(plane.x+mouse.x*plane.z*.5,plane.y-mouse.y*plane.w*.5)
        const limit=labels[i].classList.contains('on-dye') ? .212 : .157
        pale=.2126*r+.7152*g+.0722*b<limit
      }
      if(pale!==dark){
        ray.setFromCamera(mouse,camera)
        if(pick(ray))pale=dark
      }
      labels[i].classList.toggle('on-dye',pale)
    }
  }
}
