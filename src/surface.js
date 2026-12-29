import * as T from 'three/webgpu'
import { uniform } from 'three/tsl'
import FlightWorker from './motion-worker.js?worker&inline'
import { shawlPattern } from './loom.js'
import { WindBuffer } from './wind-buffer.js'
import { wovenFinish } from '../materials/cashmere/finish.js'
import { selvedge } from './selvedge.js'
import { fringe, nap, gpuNap } from './fringe.js'
import { Brush } from './brush.js'
import { Lens } from './lens.js'
import { clothShell } from './shell.js'
import { assembleFabric } from '../engine/assembly.js'

// One instance per canvas. Position and normal views point at this instance's
// linear memory. The workers never own the renderer's active buffers.
export function wovenRecipe({wasm,nx,ny,mobile,motif,settings,
  color,onView,afterPass,image}){
  const api=wasm.instance.exports
  const brush=new Brush(nx,ny)
  const tint=uniform(new T.Color(color))
  const count=(nx+1)*(ny+1)*3
  const address=api.__new(count*4,1)
  const normalAddr=api.__new(count*4,1)
  const horizonAddr=api.__new(count/3*8,1)
  const studioAddr=api.__new(count/3*16,1)
  const pos=new Float32Array(api.memory.buffer,address,count)
  const geo=new T.PlaneGeometry(1,1,nx,ny)
  const attrib=new T.BufferAttribute(pos,3).setUsage(T.DynamicDrawUsage)
  geo.setAttribute('position',attrib)
  geo.setAttribute('normal',new T.BufferAttribute(new Float32Array(api.memory.buffer,normalAddr,count),3).setUsage(T.DynamicDrawUsage))
  geo.setAttribute('horizon',new T.BufferAttribute(new Float32Array(api.memory.buffer,horizonAddr,count/3*2),2).setUsage(T.DynamicDrawUsage))
  geo.setAttribute('studio',new T.BufferAttribute(new Float32Array(api.memory.buffer,studioAddr,count/3*4),4).setUsage(T.DynamicDrawUsage))
  geo.setAttribute('contact',new T.BufferAttribute(brush.height,1).setUsage(T.DynamicDrawUsage))
  const {uv,indices}=shawlPattern(nx,ny)
  geo.attributes.uv.array.set(uv)
  geo.index.array.set(indices)
  geo.boundingSphere=new T.Sphere(new T.Vector3(),7)

  const weave={mobile,shell:true,...settings,image}
  const finish=wovenFinish(tint,brush.trace,motif,weave)
  weave.image=undefined
  const rounded=settings.round!==false
  const uniformFilter=settings.slopeRetention===false
  const surfaceAPI=uniformFilter?{...api,horizons:api.uniformHorizons}:api
  return {
    geometry:geo,...finish,afterPass,
    construct(cloth){
      const coat=clothShell(cloth,nx,ny,undefined,rounded,rounded&&settings.stream!==false,settings.strain)
      coat.bind(api,studioAddr)
      return coat
    },
    driver:cloth=>new WindBuffer(settings.cache!==false&&!uniformFilter?FlightWorker:null,wasm.module,surfaceAPI,nx,ny,cloth,{
      position:address,normal:normalAddr,horizon:horizonAddr,studio:studioAddr
    }),
    lens:(camera,cloth)=>new Lens(camera,cloth,nx,ny,onView),
    fringe:cloth=>fringe(cloth,nx,ny),
    pile:cloth=>(settings.gpu===false?nap:gpuNap)(cloth,nx,ny,brush.trace,motif,{curves:true,underfur:true,...settings}),
    binding:cloth=>settings.selvedge===false?null:selvedge(cloth,nx,ny),
    contact(dt){
      const touched=brush.active
      if(touched){
        brush.apply(dt,pos)
        geo.attributes.contact.needsUpdate=true
      }
      return touched
    },
    ready(body){
      Object.assign(body,{api,brush,tint,address})
      if(settings.optics?.debug||settings.optics?.probe||settings.optics?.black||settings.optics?.blackCloth)
        body.cloth.traverse(mesh=>{
          if(mesh.isLine&&(settings.optics.debug||settings.optics.probe||mesh.geometry.getAttribute('tuftLight')))mesh.visible=false
        })
    }
  }
}

// Render-target studies supply their own scene and clock, but use exactly
// the same surface assembly and render passes as an interactive instance.
export function createSurface(context) {
  return assembleFabric(context,wovenRecipe(context))
}
