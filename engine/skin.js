import { BufferAttribute, BufferGeometry, Mesh, Vector3 } from 'three/webgpu'

// Bind the two faces as one draw. Keep the centre sheet for contact and
// motion without rendering it through the outer skins.
export function skinMesh(cloth,geometry) {
  const mesh=new Mesh(geometry,cloth.material)
  mesh.name='Textile · two skins and binding'
  cloth.add(mesh)
  cloth.layers.disable(0)
  return mesh
}

// An edge carries the two face vertex IDs and the corresponding rim columns.
// Separate columns allow a closed physical boundary to cross a UV split.
// Interleave opposing faces, then walk all contours once per strip. This
// ordering is also used for optical depth and deterministic frame replay.
function stitchSkins(index, count, segments, columns, edges) {
  const size = count*2 + (segments-1)*columns
  const faces = new (size > 65535 ? Uint32Array : Uint16Array)(index.length*2 + 6*segments*edges.length)
  let i=0
  for (let k=0; k<index.length; k+=3) {
    const a=index[k], b=index[k+1], c=index[k+2]
    faces[i++]=a; faces[i++]=b; faces[i++]=c
    faces[i++]=count+a; faces[i++]=count+c; faces[i++]=count+b
  }
  for (let s=0; s<segments; s++) {
    const offset = count*2 + (s-1)*columns
    for (const {a,b,left,right} of edges) {
      const u = s ? offset+left : a, v = s ? offset+right : b
      const p = s+1 === segments ? count+a : offset+columns+left
      const q = s+1 === segments ? count+b : offset+columns+right
      faces[i++]=u; faces[i++]=p; faces[i++]=v
      faces[i++]=v; faces[i++]=p; faces[i++]=q
    }
  }
  return new BufferAttribute(faces,1)
}

// Offset about the *same* deformed surface. Read local gauge before float32
// storage so dynamic compression keeps its sub-pixel precision.
function offsetSkins(position, centre, normal, radius, gauge) {
  const n=radius.length
  for (let i=0,k=0; i<n; i++,k+=3) {
    const h = gauge ? (radius[i]=gauge(i)) : radius[i]
    for (let d=k; d<k+3; d++) {
      const shift=h*normal[d]
      position[d]=centre[d]+shift
      position[d+3*n]=centre[d]-shift
    }
  }
}

function createRimFrame() {
  const centre=new Vector3(), up=new Vector3(), before=new Vector3(), along=new Vector3(), outward=new Vector3()
  function sample(positions, normals, previous, id, next) {
    centre.fromArray(positions,3*id)
    up.fromArray(normals,3*id)
    before.fromArray(positions,3*previous).sub(centre).normalize()
    along.fromArray(positions,3*next).sub(centre).normalize().sub(before)
    outward.crossVectors(along,up).normalize()
    along.crossVectors(up,outward)
  }
  return {sample, centre, up, along, outward}
}

// A single parametric cross-section for indexed cuts and refined looms.
// Attributes are allocated in the same order as the submitted geometry.
// A streamed surface exposes a separate physical position array for
// contact while the vertex attribute carries texture lookup coordinates.
export function skinLayout(core,count,segments,columns,edges,{metric=false,stream=false}={}) {
  const width=columns.length, size=count*2+(segments-1)*width
  const geometry=new BufferGeometry()
  function attribute(name,n) {
    const attr=new BufferAttribute(new Float32Array(size*n),n)
    geometry.setAttribute(name,attr)
    return attr.array
  }
  const points=attribute('position',3), normal=attribute('normal',3)
  const position=stream?new Float32Array(points.length):points
  const uv=attribute('uv',2), grain=metric?attribute('grain',2):null
  const warp=metric?attribute('warp',4):null, side=attribute('skinSide',1)
  const source=metric?new Uint32Array(size):null
  const radius=new Float32Array(count)
  const row=(j,s)=>s===0?columns[j].id:s===segments?count+columns[j].id:2*count+(s-1)*width+j
  // The first triangle of a wall strip runs from the current column to
  // the next in corners 0 and 2. Keep the index convention next to the
  // stitcher so an anchor never guesses the layout from a grid width.
  const wallFace=(edge,step)=>2*(core.index.count/3+step*edges.length+edge)
  geometry.setIndex(stitchSkins(core.index.array,count,segments,width,edges))
  uv.set(core.attributes.uv.array)
  uv.set(core.attributes.uv.array,2*count)
  if(metric) {
    grain.set(core.attributes.grain.array)
    grain.set(core.attributes.grain.array,2*count)
    for(let i=0;i<count;i++)source[i]=source[count+i]=i
  }
  side.fill(1,0,count)
  side.fill(-1,count,2*count)
  // A tangent chart requires an exact zero where handedness changes.
  // Analytic arcs keep the full precision of the trigonometric samples.
  const cos=new Float64Array(segments),sin=new Float64Array(segments)
  for(let s=1;s<segments;s++){
    sin[s]=Math.sin(Math.PI*s/segments)
    cos[s]=metric && 2*s===segments ? 0 : Math.cos(Math.PI*s/segments)
    for(let j=0;j<width;j++){
      const v=row(j,s)
      side[v]=cos[s]
      if(source)source[v]=columns[j].id
    }
  }
  const frame=createRimFrame()
  const {centre,up,along,outward}=frame
  const tangent=new Vector3(),axis=new Vector3()
  function extrude(p,r,gauge,outer) {
    offsetSkins(position,p,r,radius,gauge)
    for(let j=0;j<width;j++){
      const {id,previous,next,rounded}=columns[j]
      const h=radius[id]
      frame.sample(p,r,previous,id,next)
      if(outer) {
        outer[4*j]=outward.x*h
        outer[4*j+1]=outward.y*h
        outer[4*j+2]=outward.z*h
        continue
      }
      if(warp)axis.fromArray(warp,4*id)
      const longitudinal=along.dot(axis), transverse=outward.dot(axis)
      for(let s=1;s<segments;s++){
        const v=row(j,s), k=3*v
        const y=rounded?cos[s]:1-2*s/segments, x=rounded?sin[s]:0
        const ny=rounded?y:0,nx=rounded?x:1
        for(let d=0;d<3;d++){
          const a=up.getComponent(d), b=outward.getComponent(d)
          position[k+d]=centre.getComponent(d)+h*(a*y+b*x)
          normal[k+d]=a*ny+b*nx
        }
        if(warp){
          const sign=Math.sign(cos[s])
          tangent.copy(along).multiplyScalar(longitudinal)
            .addScaledVector(outward,transverse*ny*(sign||1))
            .addScaledVector(up,-transverse*nx*(sign||1)).toArray(warp,4*v)
          warp[4*v+3]=sign && sign*warp[4*id+3]
        }
      }
    }
    if(!outer)geometry.attributes.position.needsUpdate=true
  }
  // A lighting solver may smooth normals after the physical offset.
  // The two caps still share one outward-normal convention.
  function shade(normals) {
    if(normals!==normal)normal.set(normals)
    for(let i=0;i<count*3;i++)normal[i+3*count]=-normal[i]
    geometry.attributes.normal.needsUpdate=true
    if(warp) {
      for(let i=0;i<count;i++)warp[4*(i+count)+3]=-warp[4*i+3]
      geometry.attributes.warp.needsUpdate=true
    }
  }
  return {geometry,attribute,radius,source,size,row,wallFace,position,normal,uv,grain,warp,sin,extrude,shade}
}
