((cfg, readScreen)=>{
  const raf=window.requestAnimationFrame.bind(window)
  const hex=s=>Array.from(new Uint8Array(s),b=>b.toString(16).padStart(2,'0')).join('')
  const hash=d=>crypto.subtle.digest('SHA-256',d).then(hex)
  const enc=new TextEncoder()
  const ids=new WeakMap()
  let n=0,frame,gesture=-1
  const ident=v=>{if(!ids.has(v))ids.set(v,++n);return ids.get(v)}
  const trace=window.__moves={rows:[],errors:[],events:0,started:false}
  const wrap=(obj,key,on)=>{
    const old=obj[key]
    obj[key]=function(...a){if(frame)on(...a);return old.apply(this,a)}
  }
  wrap(GPUQueue.prototype,'writeBuffer',(dest,offset,v,n=0,amount)=>{
    const unit=v.BYTES_PER_ELEMENT||1
    const len=amount===undefined?v.byteLength-unit*n:amount*unit
    const bytes=new Uint8Array(v.buffer||v,(v.byteOffset||0)+n*unit,len)
    frame.bytes+=len
    const id=ident(dest)
    frame.up.push(hash(bytes).then(h=>[id,offset,len,h]))
  })
  wrap(GPUQueue.prototype,'writeTexture',(dest,v,layout,size)=>{
    const id=ident(dest.texture)
    const bytes=new Uint8Array(v.buffer||v,v.byteOffset||0,v.byteLength)
    layout={...layout};size={...size}
    frame.bytes+=bytes.byteLength
    frame.up.push(hash(bytes).then(h=>[id,'texture',layout,size,bytes.byteLength,h]))
    if(bytes.byteLength===75776)frame.stroke=true
  })
  for(const key of ['draw','drawIndexed'])wrap(GPURenderPassEncoder.prototype,key,(...a)=>frame.draw.push([key,...a]))
  const queue=[]
  async function resolve(f){
    try{
      const [inputs]=await Promise.all([Promise.all(f.up),readScreen?.(f.idx)])
      const sha=await hash(enc.encode(JSON.stringify([inputs,f.draw])))
      trace.rows[f.idx]={sha,writes:inputs.length,draws:f.draw.length,bytes:f.bytes,stroke:f.stroke}
    }catch(e){trace.errors.push(String(e))}
  }
  window.requestAnimationFrame=fn=>raf(function(step){
    if(!document.body?.classList.contains('ready'))return fn(step)
    if(queue.length>=cfg.n)return
    const idx=queue.length
    if(cfg.touch && idx>=24 && idx<=65 && gesture!==idx){
      gesture=idx
      document.getElementById('stage').dispatchEvent(new PointerEvent('pointermove',{
        pointerId:7,pointerType:'mouse',bubbles:true,clientX:496+17*(idx-24),clientY:710+48*Math.sin((idx-24)*.12)
      }))
      trace.events++
    }
    const f=frame={idx,bytes:0,draw:[],up:[],stroke:false}
    try{return fn(50000+idx*1000/cfg.hz)}
    finally{
      frame=null
      if(f.draw.length){
        queue.push(resolve(f))
        trace.started=true
        if(queue.length===cfg.n)Promise.all(queue).then(()=>trace.done=true)
      }
    }
  })
})