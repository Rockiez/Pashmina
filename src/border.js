import { BufferAttribute, BufferGeometry, DynamicDrawUsage } from 'three/webgpu'

// The simulation knots are nearly 10 mm apart. In the macro shot the
// visible span can be as little as one and a half intervals. Subdivide
// the two long selvedges and the next row, retaining every original knot.
// The final triangle fan stitches back to the unrefined interior without
// T-junctions. A multiple of three places the phone's focal yarn exactly.
export const SEGMENTS=9

// Cardinal cubic. Continue the secant at the two cut ends. This is also
// the trajectory used by the camera, before contact moves the surface.
function weights(t){
  const a=-.5*t*(1-t)*(1-t),b=-.5*t*t*(1-t)
  return [a,1-t-2*a+b,t+a-2*b,b]
}
export function onHem(pos,x,nx,point){
  const i=Math.min(nx-1,Math.floor(x)),t=x-i
  if(!t)return point.fromBufferAttribute(pos,i)
  const w=weights(t)
  if(!i){w[1]+=2*w[0];w[2]-=w[0];w[0]=0}
  if(i===nx-1){w[2]+=2*w[3];w[1]-=w[3];w[3]=0}
  const line=pos.array
  for(let d=0;d<3;d++){
    const k=i*3+d
    point.setComponent(d,(i?w[0]*line[k-3]:0)+w[1]*line[k]+w[2]*line[k+3]+(i<nx-1?w[3]*line[k+6]:0))
  }
  return point
}

export function border(core,nx,ny,samples){
  const stride=nx+1,n=stride*(ny+1),s=SEGMENTS,span=s*nx
  const count=n+4*(s-1)*nx
  const geometry=new BufferGeometry()
  // Shared lookup between the simulated surface, visible skins,
  // individual hair roots and the yarns which turn round the edge.
  const ids=new Uint32Array(4*(span+1))
  const first=new Uint32Array(count-n),coef=new Float32Array((count-n)*4)
  const lerp=new Float32Array(count-n)
  let next=n
  for(let band=0;band<4;band++){
    const row=[0,1,ny-1,ny][band]*stride
    for(let i=0;i<=span;i++){
      const k=band*(span+1)+i
      const j=Math.floor(i/s),r=i%s
      if(!r){ids[k]=row+j;continue}
      ids[k]=next
      const h=next++-n
      const t=r/s
      first[h]=row+j
      lerp[h]=t
      const w=weights(t)
      if(j===0){w[1]+=2*w[0];w[2]-=w[0];w[0]=0}
      if(j===nx-1){w[2]+=2*w[3];w[1]-=w[3];w[3]=0}
      coef.set(w,h*4)
    }
  }
  function at(y,i){
    const band=y<2?y:y-ny+3
    return ids[band*(span+1)+i]
  }
  function edge(e,i){return ids[e*3*(span+1)+i]}
  const rim=[]
  for(let i=0;i<span;i++)rim.push(edge(0,i))
  for(let j=0;j<ny;j++)rim.push(j*stride+nx)
  for(let i=span;i>0;i--)rim.push(edge(1,i))
  for(let j=ny;j>0;j--)rim.push(j*stride)
  const index=[],flip=core.index.array[1]===stride
  const triangle=(a,b,c)=>{if(flip)index.push(a,c,b);else index.push(a,b,c)}
  for(let y=0;y<ny;y++)for(let i=0;i<nx;i++){
    const a=y*stride+i,b=a+1,c=a+stride,d=c+1
    if(!y||y===ny-1){
      for(let x=i*s;x<(i+1)*s;x++){
        triangle(at(y,x),at(y,x+1),at(y+1,x))
        triangle(at(y+1,x+1),at(y+1,x),at(y,x+1))
      }
    }else if(y===1){
      for(let x=i*s;x<(i+1)*s;x++)triangle(at(y,x),at(y,x+1),c)
      triangle(d,c,b)
    }else if(y===ny-2){
      triangle(a,b,c)
      for(let x=i*s;x<(i+1)*s;x++)triangle(at(y+1,x+1),at(y+1,x),b)
    }else{
      triangle(a,b,c)
      triangle(d,c,b)
    }
  }
  geometry.setIndex(index)
  function extend(src,out,size){
    out.set(src)
    for(let h=0,k=n*size;h<first.length;h++){
      const a=first[h]*size,t=lerp[h]
      for(let d=0;d<size;d++)out[k++]=src[a+d]+t*(src[a+d+size]-src[a+d])
    }
  }
  const att=geometry.attributes,attrs=core.attributes
  for(const name of ['position','normal','uv','horizon','studio','contact']){
    const src=attrs[name]
    if(!src)continue
    const size=src.itemSize
    const buf=new BufferAttribute(new Float32Array(count*size),size)
    if(name==='uv')extend(src.array,buf.array,size)
    else buf.setUsage(DynamicDrawUsage)
    geometry.setAttribute(name,buf)
  }
  geometry.setAttribute('skinSide',new BufferAttribute(new Float32Array(count).fill(2),1))
  function update(name){
    if(!att[name])return
    const buf=att[name]
    extend(attrs[name].array,buf.array,buf.itemSize)
    buf.needsUpdate=true
  }
  // Positions interpolate with a continuous tangent. Attributes use
  // bounded weights to keep density, thickness and irradiance positive.
  function prepare(){
    const p=attrs.position.array,out=att.position.array
    out.set(p)
    for(let h=0,k=3*n;h<first.length;h++){
      const a=3*first[h],w=h*4
      const before=Math.max(0,a-3),after=Math.min(a+6,3*n-3)
      for(let d=0;d<3;d++)out[k++]=coef[w]*p[before+d]+coef[w+1]*p[a+d]+coef[w+2]*p[a+3+d]+coef[w+3]*p[after+d]
    }
    att.position.needsUpdate=true
    update('normal')
    const v=att.normal.array
    for(let j=3*n;j<v.length;j+=3){
      const k=1/Math.sqrt(v[j]*v[j]+v[j+1]*v[j+1]+v[j+2]*v[j+2]+1e-14)
      v[j]*=k;v[j+1]*=k;v[j+2]*=k
    }
    update('contact')
  }
  function finish(){
    update('normal');update('horizon');update('studio')
  }
  // Return the exact support triangle on this edge, including the
  // transition fans. All indexing is done once at groom creation.
  function bind(a,step,u,v){
    const y=Math.floor(a/stride),row=step>0?y:y-1,col=a%stride
    if(row===0||row===ny-1){
      const x=(col+step*u)*s,i=Math.min(span-1,Math.floor(x))
      const f=x-i,g=step>0?v:1-v
      if(f+g<=1)return [at(row,i),at(row,i+1),at(row+1,i),1,f,g]
      return [at(row+1,i+1),at(row+1,i),at(row,i+1),-1,1-f,1-g]
    }
    if((y===1&&step===1)||(y===ny-1&&step===-1)){
      const w=1-v,k=Math.min(s-1,Math.floor(s*u/Math.max(w,1e-10)))
      const i=col*s+step*k
      return [at(y,i),at(y,i+step),a+step*stride,step,Math.min(w,Math.max(0,u*s-w*k)),v]
    }
    return [a,a+step,a+step*stride,step,u,v]
  }
  const thickness=new Float32Array(count)
  extend(samples.thickness,thickness,1)
  samples.thickness=thickness
  return {geometry,count,span,rim,edge,bind,prepare,finish,extend}
}
