import * as T from 'three/webgpu'
import { float, vec3 } from 'three/tsl'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'
import { gpuNap } from '../src/fringe.js'
import { loftMap } from '../materials/cashmere/loft.js'
import { NapTrace } from '../src/nap-trace.js'
import { clothShell } from '../src/shell.js'
import { selvedge } from '../src/selvedge.js'
import { backWindow } from '../materials/cashmere/shadow.js'
import { sun } from '../src/studio.js'

export function fixture(nx,ny,shared=true){
  const g=new T.PlaneGeometry(LENGTH,WIDTH,nx,ny)
  const n=(nx+1)*(ny+1)
  for(const [name,k] of [['studio',4],['horizon',2],['contact',1]]){
    g.setAttribute(name,new T.BufferAttribute(new Float32Array(n*k).fill(k===1?0:.76),k))
  }
  for(let i=0;i<n;i++){
    g.attributes.position.setY(i,-g.attributes.position.getY(i))
    g.attributes.uv.setY(i,Math.floor(i/(nx+1))/ny)
  }
  const index=g.index.array
  for(let i=0;i<index.length;i+=3)[index[i+1],index[i+2]]=[index[i+2],index[i+1]]
  const root=new T.Mesh(g,new T.MeshBasicNodeMaterial())
  const loft=loftMap(null,nx===144)
  const trace=new NapTrace()
  const motif=new T.DataTexture(new Uint8Array([17,5,18,0]),1,1)
  root.material.userData.loft=loft
  root.material.colorNode=vec3(0)
  const window=root.material.userData.backWindow=backWindow(sun,vec3(.5),float(1),nx===144)
  const coat=clothShell(root,nx,ny,loft,true,shared)
  coat.extrude();coat.shade()
  function attach(optics,wind=true,curves=true){
    const update=gpuNap(root,nx,ny,trace,motif,{curves,underfur:true,wind,optics})
    const panel=root.children.at(-1)
    const edge=curves?selvedge(root,nx,ny):null
    const rim=edge?root.children.at(-2):null
    const dispose=()=>{
      edge?.dispose()
      panel.geometry.dispose()
      panel.material.dispose()
      root.remove(panel)
    }
    return {update,panel,rim,edge,dispose}
  }
  function dispose(){
    for(const x of [g,root.material,coat.mesh.geometry,window,trace.texture,loft,motif])x.dispose()
  }
  return {root,coat,trace,attach,dispose}
}

export function buildShader(mesh,gl=false){
  const renderer=new T.WebGPURenderer({forceWebGL:gl,canvas:{width:640,height:480}})
  renderer._bindings=undefined
  renderer.hasFeature=()=>false
  if(gl)renderer.backend.extensions=new Set()
  const builder=renderer.backend.createNodeBuilder(mesh,renderer)
  builder.camera=new T.PerspectiveCamera()
  builder.scene=new T.Scene()
  builder.build()
  return builder
}
