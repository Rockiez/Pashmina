import { BufferAttribute, Euler, Quaternion } from 'three/webgpu'
import { turn, illuminate } from './studio.js'
import { HemRig } from './hem-rig.js'

// A second instance of the very same compiled WASM. Alternate two buffers
// so we never allocate a new mesh per frame. Both flat and
// smoothed normals are needed; the former define the two physical skins.
export function bakeWind({module,nx,ny,density}){
  const api=new WebAssembly.Instance(module,{env:{abort(){throw Error('Wind worker aborted')}}}).exports
  const count=(nx+1)*(ny+1)
  const start=api.__new(count*15*4,1)
  const normal=start+count*12,soft=normal+count*12
  const horizon=soft+count*12,studio=horizon+count*8
  const data=new Float32Array(api.memory.buffer,start,15*count)
  const pos=new BufferAttribute(data.subarray(0,3*count),3)
  const frame=new Euler(),rotation=new Quaternion(),hem=new HemRig(nx,ny)
  data.set(density,11*count)
  api.yarnDensity(studio,nx,ny)
  return request=>{
    const {time,flight,detail,portrait,near,inspect,shade,buffer}=request
    const t=performance.now()
    const cue=api.shape(start,nx,ny,time,flight,detail)
    const solved=performance.now()
    const packed=new Float32Array(buffer)
    if(shade){
      api.normals(start,normal,nx,ny)
      data.copyWithin(count*6,count*3,count*6)
      turn(frame,cue,flight,detail,portrait,near)
      rotation.setFromEuler(frame)
      if(inspect)hem.aim(pos,inspect,cue,rotation,1)
      illuminate(api,rotation)
      api.horizons(start,soft,horizon,nx,ny,studio)
      packed.set(data)
    }else packed.set(pos.array)
    return {time,flight,detail,cue,buffer,view:shade?rotation.toArray():null,
      drape:solved-t,work:performance.now()-t}
  }
}
