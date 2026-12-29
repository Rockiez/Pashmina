import { BufferAttribute, Matrix4, Ray, Triangle, Vector2, Vector3 } from 'three/webgpu'

// Clip the moving grid against a plane through the pointer ray. A cell
// entirely on one side cannot meet the ray, regardless of folds or stretch.
export function createPicker(mesh,nx,ny){
  const stride=nx+1, side=new Int8Array(stride*(ny+1))
  const ray=new Ray(), inverse=new Matrix4(), triangle=new Triangle()
  const local=new Vector3(), world=new Vector3()
  const index=mesh.geometry.index.array
  const {position,normal,uv}=mesh.geometry.attributes
  return caster=>{
    ray.copy(caster.ray).applyMatrix4(inverse.copy(mesh.matrixWorld).invert())
    const {origin:o,direction:d}=ray
    // Use the dominant axis for the shear, as in Ray.intersectTriangle.
    // A zero sign keeps both cells along an edge or vertex in contention.
    const x=Math.abs(d.x),y=Math.abs(d.y),z=Math.abs(d.z)
    const depth=x>=y && x>=z?0:y>=z?1:2, across=depth===0?1:0
    const shear=d.getComponent(across)/d.getComponent(depth)
    const u=o.getComponent(across),v=o.getComponent(depth),p=position.array
    for(let k=0;k<side.length;k++){
      side[k]=Math.sign((p[3*k+across]-u)-shear*(p[3*k+depth]-v))
    }

    let hit
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const k=j*stride+i
      if(Math.abs(side[k]+side[k+1]+side[k+stride]+side[k+stride+1])===4)continue
      const start=6*(j*nx+i)
      for(let t=start;t<start+6;t+=3){
        const a=index[t],b=index[t+1],c=index[t+2]
        triangle.setFromAttributeAndIndices(position,a,b,c)
        if(!ray.intersectTriangle(triangle.a,triangle.b,triangle.c,false,local))continue
        world.copy(local).applyMatrix4(mesh.matrixWorld)
        const distance=world.distanceTo(caster.ray.origin)
        if(distance<caster.near || distance>caster.far || (hit && distance>=hit.distance))continue
        const bary=triangle.getBarycoord(local,new Vector3())
        const n=Triangle.getInterpolatedAttribute(normal,a,b,c,bary,new Vector3())
        if(n.dot(ray.direction)>0)n.negate()
        hit={object:mesh,point:world.clone(),distance,normal:n,
          uv:Triangle.getInterpolatedAttribute(uv,a,b,c,bary,new Vector2()),
          faceIndex:t/3,face:{a,b,c,normal:triangle.getNormal(new Vector3())}}
      }
    }
    return hit
  }
}

// Reconstruct only the rim of the currently presented pose and only on
// a stroke. The streamed shell's position attribute contains atlas addresses,
// so Raycaster.intersectObject on the display mesh would hit those addresses.
// The coarse centre sheet remains useful for the high-volume text probes.
export function createShellPicker(cloth){
  const {count,gpu,mesh,position:p}=cloth.userData.coat
  const {attributes,index}=mesh.geometry
  const {uv,skinSide:face}=attributes,order=index.array
  const vertices=new BufferAttribute(p,3),sign=new Int8Array(vertices.count)
  const ray=new Ray(),inverse=new Matrix4(),tri=new Triangle()
  const local=new Vector3(),world=new Vector3(),weights=new Vector3()
  // The sine and cosine come from the very same float attributes as the
  // vertex shader. Interpolate the two compressed skins before adding the
  // transverse offset. Do not read back the GPU or the next worker pose.
  function unpackRim(){
    const at=attributes.position.array,r=gpu.outer
    for(let i=2*count,k=6*count;i<vertices.count;i++,k+=3){
      const j=3*at[k],b=j+3*count,h=4*(at[k+1]-4*count)
      const t=.5+.5*face.array[i],s=at[k+2]
      p[k]=p[b]+(p[j]-p[b])*t+r[h]*s
      p[k+1]=p[b+1]+(p[j+1]-p[b+1])*t+r[h+1]*s
      p[k+2]=p[b+2]+(p[j+2]-p[b+2])*t+r[h+2]*s
    }
  }
  return caster=>{
    if(gpu)unpackRim()
    ray.copy(caster.ray).applyMatrix4(inverse.copy(mesh.matrixWorld).invert())
    const {origin:o,direction:d}=ray
    const x=Math.abs(d.x),y=Math.abs(d.y),z=Math.abs(d.z)
    const depth=x>=y && x>=z?0:y>=z?1:2, across=depth===0?1:0
    const slope=d.getComponent(across)/d.getComponent(depth)
    const offset=o.getComponent(across),from=o.getComponent(depth)
    for(let i=0,k=0;i<sign.length;i++,k+=3){
      sign[i]=Math.sign(p[k+across]-offset-slope*(p[k+depth]-from))
    }
    let best=Infinity,id=-1
    const point=new Vector3()
    for(let t=0;t<order.length;t+=3){
      const a=order[t],b=order[t+1],c=order[t+2]
      if(Math.abs(sign[a]+sign[b]+sign[c])===3)continue
      tri.setFromAttributeAndIndices(vertices,a,b,c)
      if(!ray.intersectTriangle(tri.a,tri.b,tri.c,true,local))continue
      world.copy(local).applyMatrix4(mesh.matrixWorld)
      const distance=world.distanceTo(caster.ray.origin)
      if(distance<caster.near || distance>caster.far || distance>=best)continue
      id=t;best=distance;point.copy(world)
      tri.getBarycoord(local,weights)
    }
    if(id===-1)return
    const a=order[id],b=order[id+1],c=order[id+2]
    const coords=Triangle.getInterpolatedAttribute(uv,a,b,c,weights,new Vector2())
    // UVs extend a fraction of a millimetre over the lip. Map that
    // overscan back onto its boundary yarn before indexing the brush.
    coords.clampScalar(0,1)
    const side=face.getX(a)*weights.x+face.getX(b)*weights.y+face.getX(c)*weights.z
    const normal=tri.setFromAttributeAndIndices(vertices,a,b,c).getNormal(new Vector3())
    return {object:cloth,point,distance:best,uv:coords,normal,back:side<0,faceIndex:id/3}
  }
}
