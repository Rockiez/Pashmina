import {
  DataTexture, FloatType, Frustum, InstancedBufferAttribute, Matrix4, RGBAFormat, Sphere, Vector3
} from 'three/webgpu'
import { attribute, ivec2, mix, texture, textureLoad, vec4 } from 'three/tsl'
import { LENGTH, MM } from '../materials/cashmere/dimensions.js'
import { mountBinding, pitch, profile, yarnMaterial } from '../materials/cashmere/binding.js'
import { atKnot, atRim } from './knit-atlas.js'
import { rimDown } from '../materials/cashmere/rim-down.js'
import { generator } from '../materials/cashmere/cashmere.js'

const turns=Math.floor(LENGTH/pitch)
// Each edge knot stores the two *extruded* positions, the outer point of
// the rolled section, and its two-sided incident flux. Interpolation on
// an edge is exactly the barycentric interpolation of the shell's border.
function edgeAtlas(cloth,nx,ny){
  const coat=cloth.userData.coat
  const span=coat.fine?.span??nx,stride=span+1
  if(coat.gpu)return {map:coat.gpu.atlas,span,shared:true}
  const data=new Float32Array(4*8*stride)
  const map=new DataTexture(data,stride,8,RGBAFormat,FloatType)
  map.name='Selvedge · compressed faces, outside and incident flux'
  const {studio,horizon,contact}=coat.surface.attributes
  const p=coat.position,perimeter=2*span+2*ny
  function update(){
    for(let edge=0;edge<2;edge++)for(let x=0;x<=span;x++){
      const id=coat.fine?coat.fine.edge(edge,x):edge*ny*stride+x
      const rim=edge ? span+ny+span-x : x
      const a=3*id,b=a+3*coat.count,o=3*(2*coat.count+(coat.steps/2-1)*perimeter+rim)
      const dst=4*(4*edge*stride+x),row=stride*4
      for(let d=0;d<3;d++){
        data[dst+d]=p[a+d]
        data[dst+row+d]=p[b+d]
        data[dst+2*row+d]=p[o+d]
      }
      data[dst+3]=horizon.array[2*id]
      data[dst+row+3]=horizon.array[2*id+1]
      data[dst+2*row+3]=contact?.array[id]??0
      for(let d=0;d<4;d++)data[dst+3*row+d]=studio.array[4*id+d]
    }
    map.needsUpdate=true
  }
  return {map,update,span}
}

// The crown and the loose nap sample the same two extruded skins,
// contact, radial offset and illumination. No extra per-frame stream.
function edgeSampler(cloth,map,nx,ny){
  const pick=attribute('turn','vec4')
  const shared=cloth.userData.coat.gpu?texture(map):null
  function load(x,row){
    if(!shared)return textureLoad(map,ivec2(x,pick.y.mul(4).add(row)))
    const i=mix(x,x.negate().add(2*nx+ny),pick.y)
    const offset=atRim(shared,i,cloth.userData.coat.count)
    const get=channel=>atKnot(shared,offset.w,channel)
    if(row!==2)return get(row)
    const centre=get(0).xyz.add(get(1).xyz).mul(.5)
    return vec4(centre.add(offset.xyz),get(2).w)
  }
  return (i,h)=>{
    const next=i.add(1)
    return {
      topA:load(i,0),topB:load(next,0),backA:load(i,1),backB:load(next,1),
      outerA:load(i,2),outerB:load(next,2),studio:mix(load(i,3),load(next,3),h)
    }
  }
}

// Select complete simulation intervals, expanded by more than one yarn
// radius. Identity and spacing always come from material coordinates.
// No crop or camera movement can reseed a stitch or cut it in half.
export function selvedge(cloth,nx,ny){
  const atlas=edgeAtlas(cloth,nx,ny),geometry=profile(cloth.userData.coat.steps),rng=generator(1258)
  const tags=new Float32Array(2*turns*4)
  for(let i=0;i<2*turns;i++){
    tags[i*4]=i%turns+.5+(rng()-.5)*.218
    tags[i*4+1]=i<turns?0:1
    tags[i*4+2]=.295+rng()*.141
    tags[i*4+3]=(rng()-.5)*.319
  }
  const visible=new InstancedBufferAttribute(new Float32Array(tags.length),4)
  geometry.setAttribute('turn',visible)
  geometry.instanceCount=0
  const edgeSample=edgeSampler(cloth,atlas.map,atlas.span,ny)
  const down=rimDown(cloth,visible,pitch,atlas.span,edgeSample)
  const material=yarnMaterial(cloth,edgeSample,atlas.span)
  material.userData.edgeAtlas=atlas.map
  const mesh=mountBinding(cloth,geometry,material)
  const frustum=new Frustum(),sphere=new Sphere(),p=new Vector3(),q=new Vector3()
  const mv=new Matrix4(),clip=new Matrix4()
  const stride=nx+1
  const start=i=>Math.min(turns,Math.round(i*LENGTH/(nx*pitch)))
  function update(lens){
    const camera=lens.camera,pos=cloth.geometry.attributes.position
    cloth.updateWorldMatrix(true,false)
    mv.multiplyMatrices(camera.matrixWorldInverse,cloth.matrixWorld)
    clip.multiplyMatrices(camera.projectionMatrix,mv)
    frustum.setFromProjectionMatrix(clip,camera.coordinateSystem)
    const m=mv.elements
    const pixels=lens.screenHeight*Math.min(globalThis.devicePixelRatio||1,2)
      *camera.projectionMatrix.elements[5]*pitch*.5
    let count=0
    for(let edge=0;edge<2;edge++)for(let i=0;i<nx;i++){
      const id=edge*ny*stride+i
      p.fromBufferAttribute(pos,id)
      q.fromBufferAttribute(pos,id+1)
      const centre=sphere.center.copy(p).lerp(q,.5)
      sphere.radius=.5*p.distanceTo(q)+(down?2.1:1.1)/MM
      const nearest=-(m[2]*centre.x+m[6]*centre.y+m[10]*centre.z+m[14])-sphere.radius
      if(pixels<=nearest*2.4||!frustum.intersectsSphere(sphere))continue
      const a=edge*turns+start(i),b=edge*turns+start(i+1)
      visible.array.set(tags.subarray(a*4,b*4),count*4)
      count+=b-a
    }
    if(down){
      down.visible=count>0&&!cloth.material.userData.optics?.debug&&!cloth.material.userData.optics?.probe
      down.geometry.instanceCount=count
    }
    mesh.visible=count>0
    geometry.instanceCount=count
    if(!count)return
    visible.clearUpdateRanges()
    visible.addUpdateRange(0,count*4)
    visible.needsUpdate=true
    atlas.update?.()
  }
  update.dispose=()=>{
    if(down){
      cloth.remove(down)
      down.geometry.dispose()
      down.material.dispose()
    }
    cloth.remove(mesh)
    geometry.dispose()
    material.dispose()
    if(!atlas.shared)atlas.map.dispose()
  }
  return update
}
