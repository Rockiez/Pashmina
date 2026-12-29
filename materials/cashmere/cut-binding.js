import {
  Frustum, InstancedInterleavedBuffer, InterleavedBufferAttribute, Matrix4, Vector3
} from 'three/webgpu'
import { attribute, mix } from 'three/tsl'
import { nextCorner } from '../../engine/boundaries.js'
import { mountBinding, profile, yarnMaterial } from './binding.js'
import { PICKS } from './loft.js'
import { rimDown } from './rim-down.js'

// Float32 endpoints and optical fields for one visible returning pick.
// Interleave all fields to use one instance slot and no sampler slots.
const names=['turn','topA','topB','backA','backB','outerA','outerB','fluxA','fluxB',
  'chartA','chartB','offsetA','offsetB']
const stride=4*names.length, pitch=1/(PICKS*1000)

function sample(_,t) {
  const read=name=>attribute(name,'vec4')
  const pair=name=>mix(read(name+'A'),read(name+'B'),t)
  return {
    topA:read('topA'),topB:read('topB'),backA:read('backA'),backB:read('backB'),
    outerA:read('outerA'),outerB:read('outerB'),studio:pair('flux'),
    chart:pair('chart'),offset:pair('offset')
  }
}

// Stable variation in rest space. The draw slot and camera never contribute.
function noise(k) {
  let x=Math.imul(k^(k>>>16),0x7feb352d)
  x=Math.imul(x^(x>>>15),0x846ca68b)
  return ((x^(x>>>16))>>>0)/4294967296-.5
}

export function cutBinding(cloth,surface,skin,metric) {
  const {position,uv,grain,studio,horizon}=skin.geometry.attributes
  const {index}=surface.geometry
  const n=surface.vertexCount, edges=[]
  const a=new Vector3(),b=new Vector3()
  let first=0
  for(let l=0;l<skin.paths.length;l++){
    const path=skin.paths[l]
    for(let e=0;e<path.length;e++){
      if(!skin.rolled[l][e])continue
      const i=index.getX(path[e]),j=index.getX(nextCorner(path[e]))
      const u=skin.rim(l,e),v=skin.rim(l,e,skin.segments/2,true)
      a.fromArray(surface.reference,3*i)
      b.fromArray(surface.reference,3*j)
      const count=Math.round(a.distanceTo(b)/pitch)
      if(!count)continue
      edges.push({i,j,u,v,count,first})
      first+=count
    }
  }
  if(!edges.length)return
  const frustum=new Frustum(),clip=new Matrix4()
  let buffer,mesh,down
  function releaseDown() {
    cloth.remove(down)
    down.geometry.dispose()
    down.material.dispose()
  }
  function reserve(size) {
    if(buffer?.count>=size)return
    const capacity=Math.max(64,2**Math.ceil(Math.log2(size)))
    buffer=new InstancedInterleavedBuffer(new Float32Array(capacity*stride),stride)
    const geometry=profile(skin.segments)
    for(const [k,name] of names.entries())
      geometry.setAttribute(name,new InterleavedBufferAttribute(buffer,4,k*4))
    if(mesh) {
      releaseDown()
      mesh.geometry.dispose()
      mesh.geometry=geometry
    } else {
      mesh=mountBinding(cloth,geometry,yarnMaterial(cloth,sample,null,metric))
    }
    down=rimDown(cloth,geometry.attributes,pitch,null,sample,metric)
    down.material.color.set(metric.color)
  }
  const row=new Float32Array(stride)
  function endpoint(id,rim,b) {
    const copy=(slot,idx,h)=>{
      const offset=4*(slot+b)
      for(let k=0;k<3;k++)row[offset+k]=position.getComponent(idx,k)
      row[offset+3]=h
    }
    copy(1,id,horizon.getX(id))
    copy(3,id+n,horizon.getY(id))
    copy(5,rim,0)
    for(let j=0;j<4;j++){
      row[4*(7+b)+j]=studio.getComponent(id,j)
      const attr=j<2?uv:grain
      const x=attr.getComponent(id,j%2)
      row[4*(9+b)+j]=x
      row[4*(11+b)+j]=attr.getComponent(rim,j%2)-x
    }
  }
  let visible=0
  // Clip the actual animated edge against the metre-space camera. A very
  // long, coarsely triangulated cut only uploads picks inside this interval.
  function update(camera,height) {
    visible=0
    clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(clip,camera.coordinateSystem)
    const m=camera.matrixWorldInverse.elements
    const threshold=height*camera.projectionMatrix.elements[5]*pitch*.5/2.4
    const depth=p=>-(m[2]*p.x+m[6]*p.y+m[10]*p.z+m[14])
    for(const edge of edges){
      const {i,j,count}=edge
      edge.end=0
      a.fromBufferAttribute(position,i)
      b.fromBufferAttribute(position,j)
      const pad=2*Math.max(skin.radius[i],skin.radius[j])+.0011
      if(Math.min(depth(a),depth(b))>threshold+pad)continue
      let lo=0,hi=1
      for(const plane of frustum.planes){
        const x=plane.distanceToPoint(a)+pad,y=plane.distanceToPoint(b)+pad
        if(x<0&&y<0){hi=-1;break}
        if(x<0)lo=Math.max(lo,x/(x-y))
        if(y<0)hi=Math.min(hi,x/(x-y))
      }
      if(hi<lo)continue
      edge.start=Math.max(0,Math.floor(lo*count)-1)
      edge.end=Math.min(count,Math.ceil(hi*count)+1)
      visible+=edge.end-edge.start
    }
    if(!visible){
      if(mesh)mesh.visible=down.visible=false
      return
    }
    reserve(visible)
    let offset=0
    for(const edge of edges)if(edge.end){
      endpoint(edge.i,edge.u,0)
      endpoint(edge.j,edge.v,1)
      row[1]=1/edge.count
      for(let k=edge.start;k<edge.end;k++){
        const seed=3*(k+edge.first)+1
        row[0]=k+.5+.218*noise(seed)
        row[2]=.3655+.141*noise(seed+1)
        row[3]=.319*noise(seed+2)
        buffer.array.set(row,offset)
        offset+=stride
      }
    }
    buffer.clearUpdateRanges()
    buffer.addUpdateRange(0,offset)
    buffer.needsUpdate=true
    mesh.geometry.instanceCount=down.geometry.instanceCount=visible
    mesh.visible=down.visible=true
  }
  return {
    update,get count(){return visible},
    dispose(){
      if(!mesh)return
      releaseDown()
      cloth.remove(mesh)
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
}
