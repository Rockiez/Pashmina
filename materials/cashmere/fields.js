import { BufferAttribute, InterleavedBuffer, InterleavedBufferAttribute, Vector3 } from 'three/webgpu'
import { cutDistances } from '../../engine/edge-distance.js'

// On a cut mesh there is no grid stride. Measure shortening on rest edges,
// projected onto warp, weft and the two biases. A rigid rotation or a UV
// island with a different texel scale cannot create a crease.
export function yarnFields(surface, skin) {
  const {geometry,reference,positions,normals,vertexCount:n}=surface
  const mesh=skin?.geometry??geometry
  const {grain}=geometry.attributes
  const ids=geometry.index.array
  // Reuse the index buffer. A packed rest metric avoids a JS object
  // and a four-element array for every directed triangle edge.
  const edges=new Float64Array(ids.length*5), weight=new Float32Array(n*4)
  const bend=new Float32Array(n*2), strain=new Float32Array(n*4)
  const field=(name,size)=>{
    const old=mesh.getAttribute(name)
    if (old) return old
    const attr=new BufferAttribute(new Float32Array(mesh.attributes.position.count*size),size)
    mesh.setAttribute(name,attr)
    return attr
  }
  const horizon=field('horizon',2), studio=field('studio',4)
  const slack=skin?field('slack',4):null
  if(skin) {
    // The rim coordinate and four rest distances never change. Keep them
    // together so even a closed textile fits WebGPU's eight buffer slots.
    const cuts=cutDistances(surface,skin),side=mesh.attributes.skinSide
    const packed=new InterleavedBuffer(new Float32Array(side.count*5),5)
    for(let i=0;i<side.count;i++){
      for(let j=0;j<4;j++)packed.array[i*5+j]=cuts[i*4+j]
      packed.array[i*5+4]=side.getX(i)
    }
    mesh.setAttribute('edgeMM',new InterleavedBufferAttribute(packed,4,0))
    mesh.setAttribute('skinSide',new InterleavedBufferAttribute(packed,1,4))
  }
  for(let i=0;i<ids.length;i++){
    const a=ids[i],b=ids[i%3===2?i-2:i+1],j=3*a,k=3*b
    const len=(reference[k]-reference[j])**2+(reference[k+1]-reference[j+1])**2+
      (reference[k+2]-reference[j+2])**2
    if(len<1e-20)continue
    const u=grain.getX(b)-grain.getX(a),v=grain.getY(b)-grain.getY(a)
    const d=Math.max(1e-20,u*u+v*v)
    const slot=i*5
    edges[slot]=len
    edges[slot+1]=(u*u/d)**2
    edges[slot+2]=(v*v/d)**2
    edges[slot+3]=(.5*(u+v)**2/d)**2
    edges[slot+4]=(.5*(u-v)**2/d)**2
    for(let s=0;s<4;s++){
      weight[4*a+s]+=edges[slot+s+1]
      weight[4*b+s]+=edges[slot+s+1]
    }
  }

  function shape(){
    bend.fill(0)
    strain.fill(0)
    for(let k=0;k<ids.length;k++){
      const slot=k*5,len=edges[slot]
      if(!len)continue
      const a=ids[k],b=ids[k%3===2?k-2:k+1]
      const i=3*a,j=3*b
      const x=positions[j]-positions[i],y=positions[j+1]-positions[i+1],z=positions[j+2]-positions[i+2]
      const d2=x*x+y*y+z*z
      const inv=1/Math.sqrt(Math.max(1e-20,d2))
      const front=(x*normals[i]+y*normals[i+1]+z*normals[i+2])*inv
      const back=-(x*normals[j]+y*normals[j+1]+z*normals[j+2])*inv
      bend[2*a]=Math.max(bend[2*a],front)
      bend[2*a+1]=Math.max(bend[2*a+1],-front)
      bend[2*b]=Math.max(bend[2*b],back)
      bend[2*b+1]=Math.max(bend[2*b+1],-back)
      const squeeze=Math.max(0,1-d2/len)
      if(!slack || !squeeze)continue
      for(let s=0;s<4;s++){
        const value=squeeze*edges[slot+s+1]
        strain[4*a+s]+=value
        strain[4*b+s]+=value
      }
    }
    for(let i=0;i<n;i++)horizon.setXY(i,1-.53*bend[2*i],1-.53*bend[2*i+1])
    if(slack)for(let i=0;i<n*4;i++){
      const x=strain[i]/Math.max(1e-12,weight[i])
      slack.array[i]=x*x/(x*x+.0125**2)
    }
    // Both caps receive identical material data. The optical frame
    // selects the correct face using the continuous signed rim coordinate.
    for(let i=n;i<horizon.count;i++){
      const a=skin.source[i]
      horizon.copyAt(i,horizon,a)
      slack.copyAt(i,slack,a)
    }
    horizon.needsUpdate=true
    if(slack)slack.needsUpdate=true
  }
  const k=new Vector3(),r=new Vector3(),v=new Vector3()
  function irradiance(key,rim,inverse){
    k.copy(key).applyQuaternion(inverse)
    r.copy(rim).applyQuaternion(inverse)
    for(let i=0;i<n;i++){
      v.fromArray(normals,i*3)
      const a=v.dot(k),b=v.dot(r)
      const ka=horizon.getComponent(i,a<0?1:0),ra=horizon.getComponent(i,b<0?1:0)
      const x=a*ka,y=b*ra*.77
      studio.setXYZW(i,ka,ra,Math.max(0,x)+Math.max(0,y),Math.max(0,-x)+Math.max(0,-y))
    }
    for(let i=n;i<studio.count;i++)studio.copyAt(i,studio,skin.source[i])
    studio.needsUpdate=true
  }
  shape()
  return {shape,irradiance}
}
