import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'

// This file also runs in the I/O worker. Keep Three.js and the optical tables
// out of that worker. A full set, including the calibrated atlas, is atomic.
export const slots=['atlas','crease','spun','sheen','loft','structure','relief','aperture']
export async function digest(bytes){
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}

export function recipe(optics){
  // Only the calibrated, two-layer pile path has all eight images. Fall
  // through to the original generators for the other research variants.
  if(!optics.hybrid||!optics.geometry||!optics.surfacePile||
     !['both','statistical'].includes(optics.representation))return
  const {asg,table,balanced,filtered,direct,wave,diffraction,softCreases,sparseFolds,atelier}=optics
  return {asg,table,balanced,filtered,direct,wave,diffraction,softCreases,sparseFolds,atelier}
}

export function presetKey(build,settings,mobile,environment){
  return digest(new TextEncoder().encode(JSON.stringify([build,settings,mobile,environment])))
}

export async function textureKey(preset,canvas,mask){
  const source=[preset,canvas.width,canvas.height,await digest(mask)]
  return digest(new TextEncoder().encode(JSON.stringify(source)))
}

// Validate typed arrays and extents before they can reach a sampler. The
// digest also binds every sampler field, optical mean and pixel to this key.
function valid(images,mobile){
  const h=w=>Math.round(w*WIDTH/LENGTH),loft=mobile?1024:2048,yarn=mobile?2048:3072
  function matches(id,w,height,Type,depth,channels=4){
    const m=images[id]
    return m?.width===w&&m.height===height&&m.depth===depth&&m.data instanceof Type&&
      m.data.length===w*height*(depth??1)*channels&&m.data.byteLength===m.data.buffer.byteLength&&
      !!m.properties&&!!m.userData
  }
  return !!images&&matches('atlas',2048,840,Uint16Array)&&
    matches('crease',1792,h(1792)+h(512)+96,Uint8Array)&&
    matches('spun',1024,1024,Uint8Array,2)&&matches('sheen',32,32,Uint16Array)&&
    matches('loft',loft,h(loft),Uint8Array)&&matches('structure',yarn,h(yarn),Uint8Array)&&
    images.loft.counts instanceof Uint8Array&&images.loft.counts.length===loft*h(loft)&&
    matches('relief',1024,1024,Uint16Array)&&matches('aperture',512,512,Uint8Array,undefined,2)&&
    [images.spun.userData.cover,images.spun.userData.lift,images.relief.userData.pivot,
      images.relief.userData.aperture].every(Number.isFinite)
}

export async function imageDigest(images,key,mobile){
  if(!valid(images,mobile))return null
  const manifest=await Promise.all(slots.map(async id=>{
    const {data,width,height,depth,properties,userData}=images[id]
    return [id,width,height,depth,properties,userData,await digest(data)]
  }))
  return digest(new TextEncoder().encode(JSON.stringify([key,manifest,await digest(images.loft.counts)])))
}
