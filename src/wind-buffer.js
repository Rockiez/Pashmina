import { finishFabric } from '../engine/assembly.js'
import { illuminate } from './studio.js'

// One exact frame of simulation lead. Never queue an unbounded series
// of poses, and never put an old result on the screen. A late solve, a
// changed shot or an unsupported worker falls back to the same kernels.
export class WindBuffer {
  constructor(WorkerClass,module,api,nx,ny,cloth,addresses){
    this.api=api
    this.nx=nx
    this.ny=ny
    this.cloth=cloth
    this.addresses=addresses
    this.count=(nx+1)*(ny+1)
    this.hits=this.lit=this.misses=this.requests=0
    if(!WorkerClass)return
    try{
      const worker=this.worker=new WorkerClass()
      this.buffer=new ArrayBuffer(this.count*15*4)
      this.spare=new ArrayBuffer(this.buffer.byteLength)
      worker.onmessage=({data})=>{
        this.buffer=data.buffer
        this.ready=data
        this.busy=false
      }
      worker.onerror=()=>this.dispose()
      worker.postMessage({module,nx,ny,density:cloth.userData.coat.density})
    }catch{
      this.dispose()
    }
  }
  prepare(time,flight,detail,lens,touched=false){
    if(!this.worker||this.busy)return
    // Start the next pose at the *beginning* of this frame. Transfer
    // the spare so read() and surface() still own the previous result.
    // A single in-flight job bounds latency even during pointer strokes.
    const buffer=this.spare
    this.spare=this.buffer
    this.buffer=buffer
    this.busy=true
    this.requests++
    const shade=!touched&&!lens.moving&&(!lens.study||lens.study===1)
    const inspect=lens.study===1?lens.inspect:null
    this.worker.postMessage({time,flight,detail,buffer,portrait:lens.portrait,
      near:lens.near,inspect,shade},[buffer])
  }
  read(time,flight,detail){
    const r=this.ready
    if(this.busy)this.ready=null
    const {api,nx,ny,addresses:a}=this
    this.cached=null
    if(r&&r.time===time&&r.flight===flight&&r.detail===detail){
      this.hits++
      this.cached=r
      this.cloth.geometry.attributes.position.array.set(new Float32Array(r.buffer,0,this.count*3))
      return r.cue
    }
    this.misses++
    return api.shape(a.position,nx,ny,time,flight,detail)
  }
  surface(touched,record){
    const {cloth,cached:r,count:n,api,addresses:a,nx,ny}=this
    const att=cloth.geometry.attributes,coat=cloth.userData.coat
    const q=cloth.quaternion,v=r?.view
    // Lighting may be out of date on a resize or a manual orbit. In that
    // case reuse only the solved positions, and recompute the view terms.
    const exact=!touched && v && q.x===v[0] && q.y===v[1] && q.z===v[2] && q.w===v[3]
    finishFabric(coat,{
      normals(){
        if(exact)att.normal.array.set(new Float32Array(r.buffer,12*n,3*n))
        else api.normals(a.position,a.normal,nx,ny)
      },
      illuminate:()=>{
        if(exact){
          this.lit++
          att.normal.array.set(new Float32Array(r.buffer,24*n,3*n))
          att.horizon.array.set(new Float32Array(r.buffer,36*n,2*n))
          att.studio.array.set(new Float32Array(r.buffer,44*n,4*n))
        }else{
          illuminate(api,q)
          api.horizons(a.position,a.normal,a.horizon,nx,ny,a.studio)
        }
        att.position.needsUpdate=att.normal.needsUpdate=true
        att.horizon.needsUpdate=att.studio.needsUpdate=true
      }
    },touched,record)
    this.cached=null
  }
  dispose(){
    this.worker?.terminate()
    this.worker=this.ready=this.buffer=this.spare=this.cached=null
  }
}
