(() => {
  const enc=new TextEncoder()
  const hash=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),
    b=>b.toString(16).padStart(2,'0')).join('')
  const snap=async (v,n=0,len)=>{
    const a=new Uint8Array(v.buffer||v,(v.byteOffset||0)+n,len??v.byteLength-n)
    return hash(a)
  }
  const result=window.__cap={errors:[],programs:[],samplers:[],pipeline:[],draws:[],inputs:[],buffers:[],textures:[],passes:[],outputs:[],captured:false}
  const txt=result.textures,buff=result.buffers,texIds=new WeakMap(),bufIds=new WeakMap(),destroyed=new WeakSet()
  const pending=[],textures=[],mapped=new WeakMap()
  let canvas,device,active=true
  const patch=(obj,k,fn)=>{
    const old=obj[k]
    if(old)obj[k]=function(...args){return fn.call(this,old,args)}
  }
  function collect(list,meta,p){
    list.push(meta)
    pending.push(p.then(sha=>meta.sha=sha))
  }
  patch(GPUDevice.prototype,'createShaderModule',function(old,a){
    const mod=old.apply(this,a),{code}=a[0]
    collect(result.programs,{n:code.length,textures:(code.match(/:\s*texture_/g)||[]).length,
      samplers:(code.match(/:\s*sampler\b/g)||[]).length},hash(enc.encode(code)))
    return mod
  })
  patch(GPUDevice.prototype,'createSampler',function(old,a){
    const {label,...meta}=a[0]||{}
    result.samplers.push(meta)
    return old.apply(this,a)
  })
  for(const key of ['createRenderPipeline','createRenderPipelineAsync'])patch(GPUDevice.prototype,key,function(old,a){
    const {vertex,primitive,multisample,depthStencil,fragment}=a[0]
    result.pipeline.push({primitive,multisample,depthStencil,buffers:vertex.buffers,targets:fragment?.targets})
    return old.apply(this,a)
  })
  patch(GPUDevice.prototype,'createTexture',function(old,a){
    const t=old.apply(this,a)
    if(active){
      texIds.set(t,textures.length)
      textures.push(t)
      txt.push([t.width,t.height,t.depthOrArrayLayers,t.format,t.mipLevelCount,t.sampleCount,t.usage])
    }
    return t
  })
  patch(GPUTexture.prototype,'destroy',function(old,a){destroyed.add(this);return old.apply(this,a)})
  patch(GPUDevice.prototype,'createBuffer',function(old,a){
    const b=old.apply(this,a)
    if(active){
      bufIds.set(b,buff.length)
      buff.push([b.size,b.usage,!!a[0].mappedAtCreation])
    }
    return b
  })
  patch(GPUBuffer.prototype,'getMappedRange',function(old,a){
    const v=old.apply(this,a)
    if(active){
      if(!mapped.has(this))mapped.set(this,[])
      mapped.get(this).push([v,a[0]||0])
    }
    return v
  })
  patch(GPUBuffer.prototype,'unmap',function(old,a){
    if(active&&mapped.has(this)){
      for(const [v,offset] of mapped.get(this))collect(result.inputs,{kind:'mapped',id:bufIds.get(this),offset,len:v.byteLength},snap(v))
      mapped.delete(this)
    }
    return old.apply(this,a)
  })
  patch(GPUQueue.prototype,'writeBuffer',function(old,a){
    if(active){
      const [dest,offset,v,n=0,amount]=a,unit=v.BYTES_PER_ELEMENT||1
      const len=amount===undefined?v.byteLength-unit*n:amount*unit
      collect(result.inputs,{kind:'buffer',id:bufIds.get(dest),offset,len},snap(v,n*unit,len))
    }
    return old.apply(this,a)
  })
  patch(GPUQueue.prototype,'writeTexture',function(old,a){
    if(active){
      const [to,data,layout,size]=a
      // Three reuses its upload descriptors. Preserve the values at this call,
      // including layer origins and strides, before the next texture overwrites them.
      const descriptor=structuredClone({origin:to.origin,layout,size})
      collect(result.inputs,{kind:'texture',id:texIds.get(to.texture),offset:layout.offset||0,...descriptor,len:data.byteLength},snap(data))
    }
    return old.apply(this,a)
  })
  patch(GPUCanvasContext.prototype,'getCurrentTexture',function(old,a){
    const r=old.apply(this,a)
    if(this.canvas.id==='stage')canvas=r
    return r
  })
  patch(GPUCanvasContext.prototype,'configure',function(old,a){
    if(this.canvas.id==='stage'){
      device=a[0].device
      device.addEventListener('uncapturederror',e=>result.errors.push(e.error.message))
    }
    return old.apply(this,a)
  })
  patch(GPUCommandEncoder.prototype,'beginRenderPass',function(old,a){
    if(active)result.passes.push(a[0].colorAttachments.map(x=>x&&[x.loadOp,x.storeOp,!!x.resolveTarget]))
    return old.apply(this,a)
  })
  for(const k of ['draw','drawIndexed'])patch(GPURenderPassEncoder.prototype,k,function(old,a){
    if(active)result.draws.push([k,...a])
    return old.apply(this,a)
  })
  function copy(tex,id,level,encoder){
    const stride={bgra8unorm:4,rgba8unorm:4,rgba8snorm:4,rgba16float:8,rg8unorm:2,r8unorm:1,r16float:2,
      rgba32float:16,r32float:4,depth32float:4}[tex.format]
    if(!stride||!(tex.usage&GPUTextureUsage.COPY_SRC)||tex.sampleCount!==1)return
    const w=Math.max(1,tex.width>>level),h=Math.max(1,tex.height>>level),d=tex.depthOrArrayLayers
    const tight=stride*w,pitch=Math.ceil(tight/256)*256
    const buffer=device.createBuffer({size:pitch*h*d,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
    encoder.copyTextureToBuffer({texture:tex,mipLevel:level},{buffer,bytesPerRow:pitch,rowsPerImage:h},[w,h,d])
    const meta={id,level,format:tex.format,label:tex.label||'',w,h,d}
    result.outputs.push(meta)
    return async()=>{
      await buffer.mapAsync(GPUMapMode.READ)
      const src=new Uint8Array(buffer.getMappedRange()),data=new Uint8Array(tight*h*d)
      if(tight===pitch)data.set(src)
      else for(let i=0;i<h*d;i++)data.set(src.subarray(i*pitch,i*pitch+tight),i*tight)
      buffer.unmap();buffer.destroy()
      meta.sha=await hash(data)
      if(id==='screen')window.__lastPixels=data
    }
  }
  async function take(){
    active=false
    if(location.search.includes('capturePNG=1'))window.__pagePNG=document.getElementById('stage').toDataURL('image/png')
    if(!device||!canvas)throw Error('No stage texture')
    const encoder=device.createCommandEncoder()
    result.adapter=[device.adapterInfo.vendor,device.adapterInfo.architecture,device.adapterInfo.isFallbackAdapter]
    const jobs=[]
    for(const [i,t] of textures.entries()){
      if(destroyed.has(t))continue
      for(let level=0;level<t.mipLevelCount;level++)jobs.push(copy(t,i,level,encoder))
    }
    jobs.push(copy(canvas,'screen',0,encoder))
    device.queue.submit([encoder.finish()])
    await Promise.all([...pending,...jobs.filter(Boolean).map(f=>f())])
    result.app={...document.body.dataset}
    result.ink=[...document.querySelectorAll('[class]')].map(el=>[el.id,el.getAttribute('class')])
    result.captured=true
  }
  window.__pixels64=()=>{
    const bytes=window.__lastPixels
    let str=''
    for(let i=0;i<bytes.length;i+=32768)str+=String.fromCharCode(...bytes.subarray(i,i+32768))
    return btoa(str)
  }
  const raf=requestAnimationFrame.bind(window)
  window.requestAnimationFrame=fn=>raf(t=>{
    fn(t)
    if(active&&document.body?.classList.contains('ready'))take().catch(e=>{result.errors.push(String(e));result.captured=true})
  })
})()
