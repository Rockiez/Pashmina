import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry } from 'three/webgpu'
import { attribute, dot, vec2, vec3 } from 'three/tsl'

// A cubic through exactly four authored controls. Extrapolate each end
// linearly, with virtual endpoints P[-1]=-P[1] and P[4]=2P[3]-P[2].
// The attached root P[0] is always zero in the yarn's coordinate frame.
// Store the three non-zero basis weights once for all instances.
export function weights(t){
  const knot=Math.min(2,Math.floor(t*3)),f=3*t-knot
  const w=new Float64Array(6)
  w[knot]=-.5*f*(1-f)**2
  w[knot+1]=1-2.5*f*f+1.5*f*f*f
  w[knot+2]=.5*f+2*f*f-1.5*f*f*f
  w[knot+3]=-.5*f*f*(1-f)
  return [w[2]-w[0],w[3]-w[5],w[4]+2*w[5]]
}

export function curves(data,wind,steps=9){
  const {geo:source,count,offsets}=data
  const shape=new InstancedBufferGeometry()
  const indices=[],points=new BufferAttribute(new Float32Array((steps+1)*3),3)
  for(let i=0;i<=steps;i++){
    points.setXYZ(i,...weights(i/steps))
    if(i)indices.push(i-1,i)
  }
  shape.setAttribute('position',points)
  shape.setIndex(indices)
  const {napCoverage:mask,napUV}=source.attributes
  function instance(name,n){
    const buffer=new InstancedBufferAttribute(new Float32Array(n*count),n)
    shape.setAttribute(name,buffer)
    return buffer
  }
  // Eight vertex streams including the shared weights, within the
  // minimum WebGPU limit. The three free w's carry taper and diameter.
  const a=instance('napA',4),b=instance('napB',4),c=instance('napC',4)
  const uv=instance('napUV',2)
  for(let i=0;i<count;i++){
    const j=4*i,k=j*3
    a.setXYZW(i,offsets[k+3],offsets[k+4],offsets[k+5],mask.getX(j+1))
    b.setXYZW(i,offsets[k+6],offsets[k+7],offsets[k+8],mask.getX(j+2))
    c.setXYZW(i,offsets[k+9],offsets[k+10],offsets[k+11],mask.getY(j))
    uv.setXY(i,napUV.getX(j),napUV.getY(j))
  }
  shape.instanceCount=count
  data.geo=shape
  return {joints:instance('napJoints',4),bary:instance('napBary',4),flutter:wind&&instance('napFlutter',2)}
}

export function curveAt(w,mask){
  const a=attribute('napA','vec4'),b=attribute('napB','vec4'),c=attribute('napC','vec4')
  const w0=dot(w,vec3(1)).oneMinus()
  const opacity=a.w.mul(w.x.add(w0.mul(.12))).add(b.w.mul(w.y)).saturate()
  mask.assign(vec2(opacity,c.w))
  const rest=a.xyz.mul(w.x).add(b.xyz.mul(w.y)).add(c.xyz.mul(w.z))
  return {rest,t:dot(w,vec3(1/3,2/3,1)).saturate(),a:a.xyz,b:b.xyz,c:c.xyz}
}
