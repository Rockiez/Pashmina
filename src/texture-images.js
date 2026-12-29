import { DataArrayTexture, DataTexture } from 'three/webgpu'

// Share immutable pixels only. The two sides of a comparison have separate
// sources, sampler states, uniforms, GPU allocations and disposal lifetimes.
const fields=['name','format','type','internalFormat','colorSpace','channel','wrapS','wrapT',
  'wrapR','minFilter','magFilter','anisotropy','generateMipmaps','unpackAlignment','flipY','premultiplyAlpha']

export function describeImage(map){
  const {data,width,height,depth}=map.image
  const properties={}
  for(const k of fields)if(map[k]!==undefined)properties[k]=map[k]
  return {data,width,height,depth,properties,userData:{...map.userData}}
}

export function fromImage({data,width,height,depth,properties,userData}){
  const map=depth?new DataArrayTexture(data,width,height,depth):new DataTexture(data,width,height)
  for(const k of fields)if(Object.hasOwn(properties,k))map[k]=properties[k]
  map.userData={...userData}
  map.needsUpdate=true
  return map
}

// One entry per map, even after a long sequence of study changes. The
// caller supplies the same immutable design canvas for a whole session.
export function studyImages(){
  const entries=new Map()
  return (id,generate,variant='')=>{
    const previous=entries.get(id)
    if(previous?.variant===variant)return fromImage(previous.image)
    const result=generate()
    entries.set(id,{variant,image:describeImage(result)})
    return result
  }
}
