import { cashmerePixels, groomField } from '../materials/cashmere/spun-data.js'
import { readTextureRecord, writeTextureRecord } from './texture-cache-store.js'
import { imageDigest, slots } from './texture-record.js'

self.onmessage=async({data:{key,mobile,images,pattern,spin}})=>{
  const slot=mobile?'mobile':'desktop'
  try{
    if(spin){
      const tile=cashmerePixels(),groom=groomField()
      return self.postMessage({status:'ready',tile,groom},[tile.buffer,groom.data.buffer])
    }
    if(images){
      const hash=await imageDigest(images,[key,pattern],mobile)
      self.postMessage(hash?await writeTextureRecord(slot,key,{hash,pattern,images}):{status:'invalid'})
      return
    }
    const {status,value}=await readTextureRecord(slot,key)
    if(status!=='hit')return self.postMessage({status})
    if(!value.pattern||!value.hash||value.hash!==await imageDigest(value.images,[key,value.pattern],mobile))
      return self.postMessage({status:'invalid'})
    const buffers=slots.map(id=>value.images[id].data.buffer)
    buffers.push(value.images.loft.counts.buffer)
    self.postMessage({status,images:value.images,pattern:value.pattern},buffers)
  }catch{
    self.postMessage({status:'error'})
  }
}
