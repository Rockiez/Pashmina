import * as T from 'three/webgpu'
import { vec3, vec4 } from 'three/tsl'
import { createFabricSurface } from '../engine/surface.js'
import { createFabricConstruction } from '../engine/construction.js'
import { softBox } from '../engine/light.js'
import { createShading } from '../engine/shading.js'
import { behindYarns } from '../engine/optics/view-depth.js'

// Independent oracle: thickness 1 mm and extinction ln(2) per mm transmit
// exactly one half along the normal. Move entire panels, keeping topology
// fixed. Read actual hardware pixels, including the alpha channel.
export async function crossings(canvas, gl) {
  const renderer=new T.WebGPURenderer({canvas,alpha:true,forceWebGL:gl})
  await renderer.init()
  renderer.setSize(256,256,false)
  const backend=renderer.backend.device?'WebGPU':'WebGL 2'
  const key=softBox(256,3), rim=softBox(256,3)
  key.set(new T.Vector3(0,0,1),1)
  rim.set(new T.Vector3(0,0,-1),1)
  const shade=createShading(key,rim,{
    color:'#ffffff', weave:'plain', pitchMM:[1,1], roughness:.5,
    layers:[{thicknessMM:1,absorption:Math.log(2),scattering:0}]
  },true)
  const positions=[], indices=[]
  for(let i=0;i<4;i++){
    const z=i*.12,a=i*4
    positions.push(-.5,-.5,z,.5,-.5,z,-.5,.5,z,.5,.5,z)
    indices.push(a,a+1,a+2,a+2,a+1,a+3)
  }
  const surface=createFabricSurface({positions,indices},{
    sample(n,rest,out){
      out.set(rest)
      for(let i=1;i<=3;i++) if(n<i)
        for(let j=0;j<4;j++) out[12*i+3*j]+=1.2
    }
  })
  const skin=createFabricConstruction(surface,{thicknessMM:1,hem:.92})
  const cloth=new T.Mesh(surface.geometry,shade.material)
  const outer=new T.Mesh(skin.geometry,shade.material)
  cloth.add(outer)
  cloth.userData.coat={mesh:outer,closed:true}
  const view=behindYarns(vec3(.17,.29,.43),false,vec3(Math.log(2)),false,.25)
  const measure=new T.MeshBasicNodeMaterial()
  measure.fragmentNode=vec4(key.transmittance(),key.blockerCount())
  const camera=new T.PerspectiveCamera(32,1,.1,10)
  camera.position.z=2
  const plane=new T.PlaneGeometry(1,1)
  const scene=new T.Scene()
  const probe=new T.Mesh(plane,measure)
  probe.frustumCulled=false
  scene.add(probe)
  const target=new T.RenderTarget(64,64,{type:T.HalfFloatType})
  async function sample(t) {
    const data=await renderer.readRenderTargetPixelsAsync(t,t.width/2,t.height/2,1,1)
    return Array.from(data, x=>data instanceof Float32Array?x:T.DataUtils.fromHalfFloat(x))
  }
  const results=[]
  try {
    for(const n of [0,1,2,3,1,0]){
      surface.sample(n)
      skin.update()
      key.render(renderer,surface.geometry,surface.geometry.boundingSphere)
      renderer.setRenderTarget(target)
      renderer.render(scene,camera)
      renderer.setRenderTarget(null)
      const light=await sample(target)
      view.render(renderer,cloth,camera,new T.Color(0))
      const density=await sample(view.targets.stack)
      const behind=await sample(view.targets.next)
      const peels=[]
      for(const t of key.targets) peels.push(await sample(t))
      const ok=light[3]===n && light.slice(0,3).every(c=>Math.abs(c-2**-n)<.002)
        && density.slice(0,3).every(c=>Math.abs(c-n*Math.log(2))<.006)
        && Math.abs(behind[0]-(n?.17:0))<.002
      if(!ok) throw Error(JSON.stringify({backend,n,light,density,behind,peels}))
      results.push({n,light:light[0],depth:density[0],next:behind[0]})
    }
    return {backend,results}
  } finally {
    surface.dispose(); skin.dispose(); plane.dispose(); target.dispose()
    measure.dispose(); shade.dispose(); key.dispose(); rim.dispose(); view.dispose()
    await renderer.dispose()
  }
}
