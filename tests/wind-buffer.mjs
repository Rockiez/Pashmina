import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as T from 'three/webgpu'
import { Lens, DETAILS } from '../src/lens.js'
import { WindBuffer } from '../src/wind-buffer.js'
import { bakeWind } from '../src/bake-wind.js'
import { clothShell } from '../src/shell.js'
import { loftMap } from '../materials/cashmere/loft.js'
import { poseAtTime } from '../src/timing.js'

const module=await WebAssembly.compile(await readFile(new URL('../public/wind.wasm',import.meta.url)))
// Run the production worker payload in a deterministic message queue.
// Use real structured clones and detachable transfers both ways.
class Queue {
  postMessage(message,transfer=[]){
    const request=structuredClone(message,{transfer})
    if(request.module)this.run=bakeWind(request)
    else this.request=request
  }
  deliver(){
    const response=this.run(this.request)
    this.onmessage({data:structuredClone(response,{transfer:[response.buffer]})})
  }
  terminate(){this.terminated=true}
}

function room(nx,ny,Worker){
  const api=new WebAssembly.Instance(module,{env:{abort(){throw Error('WASM aborted')}}}).exports
  const n=(nx+1)*(ny+1),mesh=new T.Mesh(new T.PlaneGeometry(1,1,nx,ny))
  const attributes={position:3,normal:3,horizon:2,studio:4}
  const addresses={}
  for(const [k,width] of Object.entries(attributes))addresses[k]=api.__new(n*width*4,1)
  for(const [k,width] of Object.entries(attributes)){
    const data=new Float32Array(api.memory.buffer,addresses[k],width*n)
    mesh.geometry.setAttribute(k,new T.BufferAttribute(data,width))
  }
  mesh.geometry.setAttribute('contact',new T.BufferAttribute(new Float32Array(n),1))
  mesh.material.userData.loft=loftMap(null,nx===144)
  const coat=clothShell(mesh,nx,ny)
  coat.bind(api,addresses.studio)
  const wind=new WindBuffer(Worker,module,api,nx,ny,mesh,addresses)
  const lens=new Lens(new T.PerspectiveCamera(),mesh,nx,ny)
  lens.resize(1920,1080)
  function sample(t,a,b,touched=false){
    const cue=wind.read(t,a,b)
    lens.compose(1/60,cue,a,b)
    const {position,contact}=mesh.geometry.attributes
    contact.array.fill(0)
    if(touched){
      const i=Math.floor(n*.411)
      contact.setX(i,.004)
      position.setZ(i,position.getZ(i)+.004)
    }
    wind.surface(touched)
    const values=[position.array,...Object.values(coat.mesh.geometry.attributes).map(x=>x.array)]
    return [cue,lens.focus,...values]
  }
  return {wind,lens,sample}
}
for(const [nx,ny] of [[144,72],[216,104]]){
  const direct=room(nx,ny,null),run=room(nx,ny,Queue)
  const {wind,lens}=run
  const check=(...args)=>assert.deepEqual(run.sample(...args),direct.sample(...args))
  let matched=0
  for(const [shot,plate] of [[0],[1],[2],[0,'wide'],...DETAILS.map(s=>[s.mode,s.name])]){
    for(const env of [direct,run]){
      const details=DETAILS.find(s=>s.name===plate)
      env.lens.inspect=details?.inspect
      env.lens.to(details?.zoom??(plate==='wide'?.4:1))
      env.lens.zoom=env.lens.aim
      env.lens.resize(...(shot===1?[390,844]:[1920,1080]))
    }
    const a=+(shot===1),b=+(shot===2)
    check(0,a,b)
    for(let j=0;j<12;j++){
      const t=poseAtTime(.21+30*j/12)
      wind.prepare(t,a,b,lens)
      assert.equal(wind.buffer.byteLength,0)
      const req=wind.requests
      wind.prepare(t+1,a,b,lens)
      assert.equal(wind.requests,req,'More than one frame in flight')
      wind.worker.deliver()
      check(t,a,b)
      assert.equal(wind.lit,++matched,'Worker solved a different exposure')
    }
  }
  // An overdue, differently framed or brushed result is never displayed.
  wind.prepare(2,0,1,lens)
  check(2,0,1)
  wind.worker.deliver()
  check(2+1e-8,0,1)
  check(2,1,0)
  assert.equal(wind.hits,matched)
  check(2,0,1,true)
  assert.equal(wind.lit,matched)
  for(const env of [direct,run])env.lens.inspect=DETAILS[0].inspect
  check(2,0,1)
  assert.equal(wind.lit,matched)
  wind.prepare(3,0,1,lens,true)
  wind.worker.deliver()
  check(3,0,1,true)
  assert.equal(wind.lit,matched)
  // Production submits frame k+1 before reading k. Neither transfer may
  // detach the result still needed for extrusion or studio illumination.
  for(const env of [direct,run])env.lens.inspect=undefined
  const oldHits=wind.hits,oldLit=wind.lit
  wind.prepare(5,0,0,lens)
  for(let i=0;i<24;i++){
    wind.worker.deliver()
    const retained=wind.ready.buffer
    wind.prepare(6+i,0,0,lens)
    assert.equal(wind.buffer.byteLength,0)
    assert.equal(retained.byteLength,wind.count*15*4)
    check(5+i,0,0)
  }
  assert.equal(wind.hits-oldHits,24)
  assert.equal(wind.lit-oldLit,24)
  const worker=wind.worker
  wind.dispose()
  assert(worker.terminated&&!wind.ready&&!wind.worker)
  check(4,1,0)
  console.log(nx+' × '+ny,matched,'single and 24 pipelined identical worker poses, late / shot / touch / camera / unavailable fallbacks passed')
}
