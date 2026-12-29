import * as T from 'three/webgpu'
import { uniform } from 'three/tsl'
import FlightWorker from './motion-worker.js?worker&inline'
import { WindBuffer } from './wind-buffer.js'
import { createWeave } from './weave.js'
import { selvedge } from './selvedge.js'
import { fringe, nap, gpuNap } from './fringe.js'
import { Brush } from './brush.js'
import { Lens } from './lens.js'
import { clothShell } from './shell.js'
import { createCameraPass } from './focus.js'

// One instance per canvas. Position and normal views point at this instance's
// linear memory. The workers never own the renderer's active buffers.
export function createSurface({renderer,scene,camera,wasm,nx,ny,mobile,motif,settings,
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
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++) geo.attributes.uv.setY(j*(nx+1)+i,j/ny)
  // The loom writes rows bottom-up instead of PlaneGeometry's top-down.
  const idx=geo.index.array
  for(let k=0;k<idx.length;k+=3) [idx[k+1],idx[k+2]]=[idx[k+2],idx[k+1]]
  geo.boundingSphere=new T.Sphere(new T.Vector3(),7)

  const weave={mobile,shell:true,...settings,image}
  const cloth=new T.Mesh(geo,createWeave(tint,brush.trace,motif,weave))
  // This callback closes over the CPU-side input set. The material keeps
  // its options for disposal, but must not retain those upload buffers.
  weave.image=undefined
  const rounded=settings.round!==false
  const coat=clothShell(cloth,nx,ny,undefined,rounded,rounded&&settings.stream!==false,settings.strain)
  coat.bind(api,studioAddr)
  // A pre-shaded worker frame would bypass the reference normal filter.
  const uniformFilter=settings.slopeRetention===false
  const surfaceAPI=uniformFilter?{...api,horizons:api.uniformHorizons}:api
  const wind=new WindBuffer(settings.cache!==false&&!uniformFilter?FlightWorker:null,wasm.module,surfaceAPI,nx,ny,cloth,{
    position:address,normal:normalAddr,horizon:horizonAddr,studio:studioAddr
  })
  scene.add(cloth)
  const lens=new Lens(camera,cloth,nx,ny,onView)
  const render=createCameraPass(renderer,scene,camera,mobile,cloth,afterPass)
  const tassels=fringe(cloth,nx,ny)
  const fibres=(settings.gpu===false?nap:gpuNap)(cloth,nx,ny,brush.trace,motif,{curves:true,underfur:true,...settings})
  const updateYarns=settings.selvedge===false?null:selvedge(cloth,nx,ny)
  if(settings.optics?.debug||settings.optics?.probe||settings.optics?.black||settings.optics?.blackCloth)
    cloth.traverse(mesh=>{
      if(mesh.isLine&&(settings.optics.debug||settings.optics.probe||mesh.geometry.getAttribute('tuftLight')))mesh.visible=false
    })

  function dispose(){
    wind.dispose()
    render.dispose()
    updateYarns?.dispose()
    cloth.traverse(mesh=>{
      mesh.geometry?.dispose()
      if(mesh.material!==cloth.material)mesh.material?.dispose()
    })
    cloth.material.dispose()
    scene.remove(cloth)
  }
  return {api,brush,tint,address,pos,geo,cloth,coat,wind,lens,render,tassels,fibres,updateYarns,dispose}
}
