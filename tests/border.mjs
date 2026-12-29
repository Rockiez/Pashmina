import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import * as T from 'three/webgpu'
import {float,vec3} from 'three/tsl'
import {clothShell} from '../src/shell.js'
import {loftMap} from '../materials/cashmere/loft.js'
import {selvedge} from '../src/selvedge.js'
import {endsPerTurn} from '../materials/cashmere/rim-down.js'
import {gpuNap} from '../src/fringe.js'
import {Brush} from '../src/brush.js'
import {createShellPicker} from '../src/pick.js'
import {poseAtTime,presentationTime} from '../src/timing.js'
import {Lens,DETAILS} from '../src/lens.js'
import {sun} from '../materials/cashmere/aperture.js'
import {backWindow} from '../materials/cashmere/shadow.js'
import {MM,LENGTH,WIDTH} from '../materials/cashmere/dimensions.js'

const {instance:{exports:api}}=await WebAssembly.instantiate(
  readFileSync(new URL('../public/wind.wasm',import.meta.url)),{env:{abort(){throw Error('WASM abort')}}})
const frames=process.argv.includes('--loop')?60:10
function closed(coat){
  const geo=coat.mesh.geometry, V=geo.attributes.position.count
  const idx=geo.index.array, edges=new Set()
  assert.equal(idx.length/3,2*V-4)
  for(let i=0;i<idx.length;i+=3)for(let t=0;t<3;t++){
    const a=idx[i+t],b=idx[i+(t+1)%3]
    assert(a<V&&b<V&&a!==b&&!edges.has(V*a+b))
    edges.add(V*a+b)
  }
  for(const e of edges)assert(edges.has(V*(e%V)+Math.floor(e/V)),'unpaired edge')
}
// Every actual root, including the short pile, must land on a rendered
// triangle and reproduce the original material coordinate to float precision.
function roots(mesh,nx,ny,brush){
  const nap=gpuNap(mesh,nx,ny,brush.trace,null,{curves:true,underfur:true})
  const coat=mesh.userData.coat, n=coat.count
  assert.equal(nap.uploadBytes,0)
  const {napJoints:s,napBary:w,napUV:coord}=mesh.children.at(-1).geometry.attributes
  const {uv}=coat.surface.attributes
  const index=coat.surface.index.array,triangles=new Set()
  const key=(a,b,c)=>n*(n*a+b)+c
  for(let i=0;i<index.length;i+=3){
    const a=index[i],b=index[i+1],c=index[i+2]
    triangles.add(key(a,b,c));triangles.add(key(b,c,a));triangles.add(key(c,a,b))
  }
  let error=0
  for(let i=0;i<nap.count;i++){
    const a=s.getX(i),b=s.getY(i),c=s.getZ(i),u=w.getX(i),v=w.getY(i)
    assert(triangles.has(key(a,b,c)),'unsupported strand '+i)
    assert(u>=0&&v>=0&&u+v<=1.000001)
    const x=uv.getX(a)*(1-u-v)+uv.getX(b)*u+uv.getX(c)*v
    const y=uv.getY(a)*(1-u-v)+uv.getY(b)*u+uv.getY(c)*v
    error=Math.max(error,MM*Math.hypot((coord.getX(i)-x)*LENGTH,(coord.getY(i)-y)*WIDTH))
  }
  assert(error<.00042,'root displacement '+error)
  console.log(nx,'attached fibres',nap.count,'maximum UV error in mm',error)
}

// Independently intersect the authored perimeter triangles. Compare their
// barycentrics with the four atlas taps used by a loose hair on either hem.
function checkLip(cpu,coat,ny){
  const {steps,count,gpu,fine}=coat
  const span=fine.span,perimeter=fine.rim.length
  const atlas=gpu.atlas.image.data,index=cpu.mesh.geometry.index.array
  const V=(a,i)=>new T.Vector3().fromArray(a,i)
  const sample=(j,k)=>{
    const f=4*j,id=16*gpu.outer[f+3]
    const top=V(atlas,id),back=V(atlas,id+4),outer=V(gpu.outer,f)
    const angle=Math.PI*k/steps
    return top.clone().lerp(back,.5).addScaledVector(top.sub(back),Math.cos(angle)*.5)
      .addScaledVector(outer,Math.sin(angle))
  }
  let high=0
  for(const far of [0,1])for(let x=0;x<span;x+=17)for(let k=0;k<steps;k++){
    const j=far?2*span+ny-x:x,next=j+(far?-1:1)
    assert.equal(fine.edge(far,x),gpu.outer[j*4+3])
    const a=sample(j,k),b=sample(j,k+1),c=sample(next,k),d=sample(next,k+1)
    for(const [u,v] of [[.17,.27],[.43,.88],[.81,.11],[.74,.61]]){
      const h=far?1-u:u
      const shift=h+v>1
      const offset=cpu.surface.index.count*2+6*(perimeter*k+j-far)+(shift?3:0)
      const w=shift?[1-v,1-h,v+h-1]:[1-h-v,v,h]
      const expected=new T.Vector3()
      for(let m=0;m<3;m++){
        const id=index[offset+m]
        assert(id<count*2+perimeter*(steps-1))
        expected.addScaledVector(V(cpu.position,3*id),w[m])
      }
      const linear=a.clone().lerp(c,u).lerp(b.clone().lerp(d,u),v)
      const cross=d.clone().sub(c).sub(b).add(a)
      const weight=far?Math.min(u,v):Math.max(0,u+v-1)
      const root=linear.addScaledVector(cross,weight-u*v)
      high=Math.max(high,MM*root.distanceTo(expected))
    }
  }
  assert(high<.00025,'folded hair attachment '+high+' mm')
  return high
}

for(const [nx,ny,width,height] of [[144,72,390,844],[216,104,1920,1080]]){
  const n=(nx+1)*(ny+1),pos=api.__new(n*12,1),norm=api.__new(n*12,1)
  const geo=new T.PlaneGeometry(1,1,nx,ny),brush=new Brush(nx,ny)
  geo.setAttribute('position',new T.BufferAttribute(new Float32Array(api.memory.buffer,pos,n*3),3))
  geo.setAttribute('normal',new T.BufferAttribute(new Float32Array(api.memory.buffer,norm,n*3),3))
  geo.setAttribute('contact',new T.BufferAttribute(brush.height,1))
  for(const [name,size] of [['horizon',2],['studio',4]])
    geo.setAttribute(name,new T.BufferAttribute(new Float32Array(n*size),size))
  for(let i=0;i<n;i++)geo.attributes.uv.setY(i,Math.floor(i/(nx+1))/ny)
  const idx=geo.index.array
  for(let k=0;k<idx.length;k+=3)[idx[k+1],idx[k+2]]=[idx[k+2],idx[k+1]]
  const mesh=new T.Mesh(geo,new T.MeshBasicMaterial({side:T.FrontSide}))
  const loft=loftMap(null,nx===144)
  const cpu=clothShell(mesh,nx,ny,loft,true,false)
  cpu.mesh.geometry.boundingSphere=new T.Sphere(new T.Vector3(),7)
  mesh.material=new T.MeshBasicNodeMaterial({side:T.FrontSide})
  mesh.material.colorNode=vec3(1)
  mesh.material.userData.backWindow=backWindow(sun,vec3(1),float(1),nx===144)
  const coat=clothShell(mesh,nx,ny,loft,true,true),pick=createShellPicker(mesh)
  closed(coat);roots(mesh,nx,ny,brush)
  const turn=selvedge(mesh,nx,ny)
  const [down,crowns]=mesh.children.slice(-2)
  assert.equal(down.geometry.attributes.turn,crowns.geometry.attributes.turn)
  assert.equal(down.geometry.index.count,endsPerTurn*12*2)
  assert.equal(crowns.material.userData.edgeAtlas,coat.gpu.atlas)
  assert.equal(endsPerTurn,16)
  assert.equal(down.geometry.attributes.position.count,endsPerTurn*13)
  let worstLip=0,visible=0
  const caster=new T.Raycaster(),camera=new T.PerspectiveCamera(35,1,.1,32)
  const lens=new Lens(camera,mesh,nx,ny)
  lens.resize(width,height)
  const times=[]
  let hits=0,centres=0,backs=0,misses=0,worst=0,rim=0,unpack=0
  for(const {inspect,mode,time,zoom} of DETAILS){
    lens.inspect=inspect;lens.to(zoom);lens.zoom=zoom
    for(let f=0;f<frames;f++){
      const t=poseAtTime(presentationTime(time)+f*30/frames)
      const cue=api.shape(pos,nx,ny,t,0,+(mode===2))
      lens.compose(1/60,cue,0,+(mode===2))
      api.normals(pos,norm,nx,ny)
      cpu.extrude();cpu.shade();coat.extrude();coat.shade()
      mesh.updateMatrixWorld(true)
      turn(lens)
      visible+=down.geometry.instanceCount
      assert.equal(down.geometry.instanceCount,crowns.geometry.instanceCount)
      assert.equal(down.visible,crowns.visible)
      assert.equal(down.visible,down.geometry.instanceCount>0)
      if(!f)worstLip=Math.max(worstLip,checkLip(cpu,coat,ny))
      for(const [x,y] of [[0,0],[-.6,.31],[.32,-.15],[.1,.012]]){
        caster.setFromCamera(new T.Vector2(x,y),camera)
        const before=performance.now(),hit=pick(caster)
        times.push(performance.now()-before)
        const expected=caster.intersectObject(cpu.mesh,false)[0]
        assert.equal(!!hit,!!expected,'visibility disagreement')
        if(!x){
          centres++
          assert(hit&&Math.abs(hit.uv.x-inspect.u)*MM*LENGTH<3&&hit.uv.y*MM*WIDTH<3,'missed fold')
          brush.stroke(hit,.00056,.00023,true,1/60)
          assert(brush.marks.length&&Number.isFinite(brush.marks[0].depth))
          brush.marks.length=0
        }
        if(!hit){misses++;continue}
        const diff=MM*hit.point.distanceTo(expected.point)
        worst=Math.max(worst,diff)
        assert(diff<.02,'depth error '+diff+'mm')
        const uv=expected.uv.clampScalar(0,1)
        assert(MM*Math.hypot((uv.x-hit.uv.x)*LENGTH,(uv.y-hit.uv.y)*WIDTH)<.025)
        assert(hit.normal.dot(caster.ray.direction.clone().applyQuaternion(mesh.quaternion.clone().invert()))<0)
        hits++;if(hit.back)backs++
        if(hit.faceIndex>=coat.surface.index.count*2/3)rim++
      }
      if(!f)for(let k=6*coat.count;k<coat.position.length;k++){
        unpack=Math.max(unpack,MM*Math.abs(coat.position[k]-cpu.position[k]))
      }
    }
  }
  assert(unpack<.00025&&hits&&backs&&misses&&rim)
  assert(visible>0)
  turn.dispose()
  assert(!mesh.children.includes(down)&&!mesh.children.includes(crowns))
  times.sort((a,b)=>a-b)
  console.log(nx,{centres,hits,backs,rim,misses,worst,unpack,worstLip,visible,median:times[times.length/2]})
  mesh.material.userData.backWindow.dispose()
}
