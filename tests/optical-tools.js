// Deterministic, local-only browser readback. No screenshot conversion
// touches the linear buffer. The first line describes each binary payload.
export class Capture {
  parts=[]
  index=[]
  put(name,data){
    const part=data instanceof Blob?data:new Blob([data])
    this.index.push([name,part.size])
    this.parts.push(part)
  }
  json(name,object){this.put(name+'.json',JSON.stringify(object))}
  async png(name,canvas){
    this.put(name+'.png',await new Promise(resolve=>canvas.toBlob(resolve,'image/png')))
  }
  async hdr(name,scene,roi){
    const {renderer,render}=scene
    const t=render.linearTarget
    const [x,y,w,h]=roi??[0,0,t.width,t.height]
    const gl=renderer.backend.isWebGLBackend
    const pixels=await renderer.readRenderTargetPixelsAsync(t,x,gl?t.height-y-h:y,w,h)
    if(pixels.length!==w*h*4)throw Error('Unaligned RGB readback '+pixels.length+' at '+w+'×'+h)
    const dtype=pixels.BYTES_PER_ELEMENT===2?'f16':'f32'
    this.put(name+'.'+dtype,pixels)
    return {name,rect:[x,y,w,h],type:dtype,bottomUp:!!gl}
  }
  offer(id,button=document.querySelector('button')){
    const blob=new Blob([JSON.stringify(this.index)+'\n',...this.parts])
    const anchor=document.createElement('a')
    anchor.href=URL.createObjectURL(blob)
    anchor.download='Optics-'+id+'.bin'
    button.disabled=false
    button.textContent='保存 '+id+' · '+(blob.size/1e6).toFixed(1)+' MB'
    button.onclick=()=>anchor.click()
    // The optional local suite receives the identical blob instead of
    // opening a browser download dialog for every individual sample.
    if(window.parent!==window&&new URLSearchParams(location.search).get('series')==='1')
      window.parent.postMessage({capture:id,body:blob},location.origin)
    this.parts.length=0
  }
}

export function limits(renderer){
  const gpu=renderer.backend.device
  if(gpu){
    const {maxBindGroups,maxSampledTexturesPerShaderStage,maxSamplersPerShaderStage,maxStorageBuffersPerShaderStage,maxUniformBuffersPerShaderStage,maxTextureDimension2D}=gpu.limits
    return {api:'WebGPU',maxBindGroups,maxSampledTexturesPerShaderStage,maxSamplersPerShaderStage,maxStorageBuffersPerShaderStage,maxUniformBuffersPerShaderStage,maxTextureDimension2D,features:[...gpu.features]}
  }
  const gl=renderer.backend.gl
  return {api:'WebGL 2',maxTextures:gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),
    maxVertexTextures:gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS),
    totalTextures:gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)}
}
export function describe(s){
  return {api:limits(s.renderer),w:s.renderer.domElement.width,h:s.renderer.domElement.height,
    nx:s.nx,ny:s.ny,span:500*s.lens.focus/s.camera.projectionMatrix.elements[0],
    view:s.camera.projectionMatrix.elements.slice(),pose:s.cloth.matrixWorld.elements.slice(),time:s.start,camera:s.camera.matrixWorld.elements.slice(),
    focus:s.lens.focus,magnification:s.lens.magnification,aperture:s.lens.aperture,anchor:s.lens.inspect?.u,
    fibres:s.fibres.count,resources:{...s.renderer.info.memory}}
}
export function disposeStage(s){
  s.dispose()
  return s.renderer.dispose()
}
