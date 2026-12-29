import { REVISION } from 'three/webgpu'
import build from 'virtual:texture-version'
import TextureWorker from './texture-worker.js?worker&inline'
import { motifPixels, loftMap } from '../materials/cashmere/loft.js'
import { cashmereTile, yarnStructure } from '../materials/cashmere/cashmere.js'
import { spunWithGroom } from '../materials/cashmere/optics/raised-nap.js'
import { describeImage, fromImage } from './texture-images.js'
import { presetKey, recipe, slots, textureKey } from './texture-record.js'

// Short-lived workers keep IndexedDB structured cloning and integrity checks
// off the animation thread. No render resource is transferred out of the scene.
function exchange(message,transfers=[]){
  return new Promise(resolve=>{
    let worker
    const timer=setTimeout(()=>finish({status:'timeout'}),message.images?6500:1500)
    function finish(result){
      clearTimeout(timer)
      worker?.terminate()
      resolve(result)
    }
    try{
      worker=new TextureWorker()
      worker.onmessage=e=>finish(e.data)
      worker.onerror=e=>{e.preventDefault();finish({status:'error'})}
      worker.postMessage(message,transfers)
    }catch{finish({status:'unavailable'})}
  })
}

const idle=()=>new Promise(resolve=>{
  if(globalThis.requestIdleCallback)requestIdleCallback(resolve,{timeout:100})
  else setTimeout(resolve,16)
})

async function save(images,key,mobile,signature){
  try{
    const pattern=await signature
    if(!pattern)return 'error'
    // The count grid is disposable. The eight images belong to the renderer.
    const copy={},transfers=[images.loft.counts.buffer]
    for(const id of slots){
      await idle()
      const source=images[id],data=source.data.slice()
      copy[id]={...source,data}
      transfers.push(data.buffer)
    }
    return (await exchange({key,mobile,pattern,images:copy},transfers)).status
  }catch{return 'error'}
}

// Start the versioned lookup alongside device initialization. The second
// key binds a verified set to this browser's actual inlay pixels.
export async function preloadTextures(mobile,optics,enabled){
  if(!enabled)return {status:'disabled'}
  const settings=recipe(optics)
  if(!settings)return {status:'bypass'}
  try{
    if(!globalThis.indexedDB||!globalThis.crypto?.subtle||!globalThis.Worker)
      return {status:'unavailable'}
    const env=[REVISION,navigator.userAgent,new Uint8Array(new Uint16Array([1]).buffer)[0]]
    const key=await presetKey(build,settings,mobile,env)
    return {key,mobile,...await exchange({key,mobile})}
  }catch(error){
    const denied=['SecurityError','NotAllowedError','InvalidStateError'].includes(error?.name)
    return {status:denied?'unavailable':'error'}
  }
}

export async function prepareTextures(motif,{key,mobile,status,pattern,images}){
  if(!['hit','miss','invalid'].includes(status))return {status}
  const mask=motifPixels(motif)
  const signature=textureKey(key,motif.image,mask).catch(()=>null)
  if(images&&pattern===await signature)
    return {status:'hit',atlas:images.atlas.data,image:id=>fromImage(images[id])}
  // A different painting affects only loft and yarn structure. The six
  // independent images are still exact for this recipe. Never use incomplete
  // or corrupt input for the incremental update.
  const inputs={mask,previous:images}
  const collected=images?{...images}:{}
  const early={}
  if(!images&&navigator.hardwareConcurrency>1){
    // Only one helper at a time. The two independent, seeded fibre sheets
    // run concurrently with the longer inlay -> loft -> yarn dependency chain.
    const job=exchange({spin:true})
    early.loft=loftMap(motif,mobile,inputs)
    early.structure=yarnStructure(mobile,early.loft)
    const {status,tile,groom}=await job
    if(status==='ready')early.spun=spunWithGroom(cashmereTile(tile),groom)
  }
  return {
    status:images?'partial':status,atlas:images?.atlas.data,
    image(id,generate){
      if(images&&id!=='loft'&&id!=='structure')return fromImage(images[id])
      const map=early[id]??generate(inputs)
      collected[id]=describeImage(map)
      if(id==='loft')collected.loft.counts=inputs.counts
      if(id==='structure')inputs.mask=inputs.previous=null
      return map
    },
    save(atlas){
      collected.atlas=describeImage(atlas)
      return save(collected,key,mobile,signature)
    }
  }
}
