import { BufferAttribute, BufferGeometry, Mesh, Vector3 } from 'three/webgpu'
import { LENGTH, WIDTH } from './dimensions.js'
import { attachSlack } from './crease-weights.js'
import { knitAtlas } from './knit-atlas.js'
import { border } from './border.js'
import { measureLoft } from './loft.js'

// Strokes pick the outer shell. Both the low-cost
// centre-sheet reference and the finished closed shell count at most
// one optical crossing per entry into a fold.
export function clothShell(cloth,nx,ny,loft=cloth.material.userData.loft,refine=false,stream=false,strain){
  const samples=measureLoft(loft,nx,ny)
  const fine=refine?border(cloth.geometry,nx,ny,samples):null
  const core=fine?.geometry??cloth.geometry
  const stride=nx+1,count=fine?.count??stride*(ny+1)
  // Walk the border counter-clockwise, sharing corners. Four arcs close
  // the edge with real triangles. Both caps use the same two face rings.
  const rim=fine?.rim??[]
  if(!fine){
    for(let x=0;x<nx;x++)rim.push(x)
    for(let y=0;y<ny;y++)rim.push(y*stride+nx)
    for(let x=nx;x>0;x--)rim.push(ny*stride+x)
    for(let y=ny;y>0;y--)rim.push(y*stride)
  }
  const steps=fine?8:4,perimeter=rim.length
  const verts=2*count+(steps-1)*perimeter
  const shell=new BufferGeometry()
  // Explicit version updates once per solved pose. In Three r188 a
  // DynamicDrawUsage stream is uploaded on every pass, even unchanged.
  const named=(name,n)=>{
    const a=new BufferAttribute(new Float32Array(verts*n),n)
    shell.setAttribute(name,a)
    return a.array
  }
  const vertices=named('position',3)
  const position=stream?new Float32Array(vertices.length):vertices,normal=named('normal',3)
  const uv=named('uv',2),face=named('skinSide',1)
  const fields=stream?[]:['horizon','studio','contact'].filter(name=>core.attributes[name])
    .map(name=>{
      const source=core.attributes[name],dest=named(name,source.itemSize)
      return {source,dest,n:source.itemSize}
    })
  // Centre meshes are still used by shared TSL nodes in the shadow and
  // underlayer passes. A value outside [-1,1] means raster winding.
  if(!fine)core.setAttribute('skinSide',new BufferAttribute(new Float32Array(count).fill(2),1))
  const indices=[]
  const order=core.index.array
  for(let i=0;i<order.length;i+=3){
    const a=order[i],b=order[i+1],c=order[i+2]
    indices.push(a,b,c,count+a,count+c,count+b)
  }
  uv.set(core.attributes.uv.array)
  uv.set(core.attributes.uv.array,count*2)
  face.fill(1,0,count)
  face.fill(-1,count,2*count)
  const row=(k,j)=>k===0?rim[j]:k===steps?rim[j]+count:count*2+(k-1)*perimeter+j
  const cos=[],sin=[]
  for(let k=0;k<steps;k++){
    const angle=Math.PI*k/steps
    cos.push(Math.cos(angle));sin.push(Math.sin(angle))
    for(let j=0;j<perimeter;j++){
      const next=(j+1)%perimeter
      const a=row(k,j),b=row(k+1,j),c=row(k,next),d=row(k+1,next)
      indices.push(a,b,c,c,b,d)
      if(k){
        const i=rim[j]
        // Unwrap the rounded rim over a narrow continuation of the
        // selvedge. A small overscan avoids a singular tangent frame.
        const x=uv[i*2],y=uv[i*2+1]
        const roll=sin[k]*samples.thickness[i]*.5
        uv[a*2]=x+(x===0?-1:x===1?1:0)*roll/LENGTH
        uv[a*2+1]=y+(y===0?-1:y===1?1:0)*roll/WIDTH
        face[a]=cos[k]
      }
    }
  }
  shell.setIndex(indices)
  const mesh=new Mesh(shell,cloth.material)
  mesh.name='Cashmere · two skins and rounded binding'
  mesh.frustumCulled=false
  cloth.add(mesh)
  cloth.layers.disable(0)
  const updateSlack=cloth.material.userData.creaseRelief?
    attachSlack(shell,cloth.geometry,nx,ny,count,fine,strain):null
  const gpu=stream?knitAtlas(mesh,core,rim,count,steps,position):null
  const radius=new Float32Array(count)
  const centre=new Vector3(),along=new Vector3(),before=new Vector3(),out=new Vector3(),n=new Vector3()
  // Capture unsmoothed geometric normals before the horizon solver
  // averages them for the soft nap. Local contact compresses the pile.
  function extrude(){
    fine?.prepare()
    const p=core.attributes.position.array,r=core.attributes.normal.array
    const contact=core.attributes.contact?.array
    for(let i=0,k=0;i<count;i++,k+=3){
      const squeeze=contact?Math.min(1,Math.abs(contact[i])/.012):0
      const h=radius[i]=samples.thickness[i]*.5*(1-.16*squeeze)
      for(let d=k;d<k+3;d++){
        const shift=h*r[d]
        position[d]=p[d]+shift
        position[d+3*count]=p[d]-shift
      }
    }
    for(let j=0;j<perimeter;j++){
      const id=rim[j],offset=id*3
      centre.fromArray(p,offset)
      n.fromArray(r,offset)
      before.fromArray(p,3*rim[(j+perimeter-1)%perimeter]).sub(centre).normalize()
      along.fromArray(p,3*rim[(j+1)%perimeter]).sub(centre).normalize().sub(before)
      out.crossVectors(along,n).normalize()
      if(gpu){
        const k=4*j
        gpu.outer[k]=out.x*radius[id]
        gpu.outer[k+1]=out.y*radius[id]
        gpu.outer[k+2]=out.z*radius[id]
        continue
      }
      for(let k=1;k<steps;k++){
        const dest=3*row(k,j)
        for(let d=0;d<3;d++){
          const dir=cos[k]*r[offset+d]+sin[k]*out.getComponent(d)
          position[dest+d]=p[offset+d]+radius[id]*dir
          normal[dest+d]=dir
        }
      }
    }
    if(!gpu)shell.attributes.position.needsUpdate=true
  }
  function shade(){
    updateSlack?.()
    fine?.finish()
    if(gpu){gpu.finish();return}
    const r=core.attributes.normal.array
    normal.set(r)
    for(let i=0;i<3*count;i++)normal[i+3*count]=-r[i]
    shell.attributes.normal.needsUpdate=true
    for(const {source,dest,n} of fields){
      const a=source.array
      dest.set(a);dest.set(a,n*count)
      for(let j=0;j<perimeter;j++){
        const i=n*rim[j]
        for(let k=1;k<steps;k++){
          const dst=n*row(k,j)
          for(let c=0;c<n;c++)dest[dst+c]=a[i+c]
        }
      }
    }
    for(const name of ['horizon','studio','contact']){
      if(shell.attributes[name])shell.attributes[name].needsUpdate=true
    }
  }
  function bind(api,studioAddr){
    // This one-time factorization consumes a scratch copy before the
    // lighting pass reuses its output buffer. No WASM views are detached.
    new Float32Array(api.memory.buffer,studioAddr,samples.density.length).set(samples.density)
    api.yarnDensity(studioAddr,nx,ny)
  }
  if(fine)shell.addEventListener('dispose',()=>core.dispose())
  const coat={...samples,mesh,count,position,radius,extrude,shade,bind,steps,fine,gpu,surface:core,
    get strainBackend(){return updateSlack?.backend??'off'},
    get strainFallbacks(){return updateSlack?.fallbacks??0}}
  cloth.userData.coat=coat
  return coat
}
