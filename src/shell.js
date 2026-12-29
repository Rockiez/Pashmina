import { BufferAttribute } from 'three/webgpu'
import { skinLayout, skinMesh } from '../engine/skin.js'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'
import { attachSlack } from './crease-weights.js'
import { knitAtlas } from './knit-atlas.js'
import { border } from './border.js'
import { measureLoft } from '../materials/cashmere/loft.js'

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
  const edges=rim.map((a,left)=>{
    const right=(left+1)%perimeter
    return {a,b:rim[right],left,right}
  })
  const columns=rim.map((id,j)=>({
    id,previous:rim[(j+perimeter-1)%perimeter],next:rim[(j+1)%perimeter],rounded:true
  }))
  const layout=skinLayout(core,count,steps,columns,edges,{stream})
  const {geometry:shell,position,uv,radius,attribute:named,sin}=layout
  const fields=stream?[]:['horizon','studio','contact'].filter(name=>core.attributes[name])
    .map(name=>{
      const source=core.attributes[name],dest=named(name,source.itemSize)
      return {source,dest,n:source.itemSize}
    })
  // Centre meshes are still used by shared TSL nodes in the shadow and
  // underlayer passes. A value outside [-1,1] means raster winding.
  if(!fine)core.setAttribute('skinSide',new BufferAttribute(new Float32Array(count).fill(2),1))
  // Continue the authored selvedge a narrow distance across the arc.
  for(let k=1;k<steps;k++)for(let j=0;j<perimeter;j++){
    const a=layout.row(j,k), i=rim[j]
    const x=uv[i*2],y=uv[i*2+1]
    const roll=sin[k]*samples.thickness[i]*.5
    uv[a*2]=x+(x===0?-1:x===1?1:0)*roll/LENGTH
    uv[a*2+1]=y+(y===0?-1:y===1?1:0)*roll/WIDTH
  }
  const mesh=skinMesh(cloth,shell)
  mesh.name='Cashmere · two skins and rounded binding'
  mesh.frustumCulled=false
  const updateSlack=cloth.material.userData.creaseRelief?
    attachSlack(shell,cloth.geometry,nx,ny,count,fine,strain):null
  const gpu=stream?knitAtlas(mesh,core,rim,count,steps,position):null
  // Capture unsmoothed geometric normals before the horizon solver
  // averages them for the soft nap. Local contact compresses the pile.
  function extrude(){
    fine?.prepare()
    const p=core.attributes.position.array,r=core.attributes.normal.array
    const contact=core.attributes.contact?.array
    layout.extrude(p,r,i=>{
      const squeeze=contact?Math.min(1,Math.abs(contact[i])/.012):0
      return samples.thickness[i]*.5*(1-.16*squeeze)
    },gpu?.outer)
  }
  function shade(){
    updateSlack?.()
    fine?.finish()
    if(gpu){gpu.finish();return}
    layout.shade(core.attributes.normal.array)
    for(const {source,dest,n} of fields){
      const a=source.array
      dest.set(a);dest.set(a,n*count)
      for(let j=0;j<perimeter;j++){
        const i=n*rim[j]
        for(let k=1;k<steps;k++){
          const dst=n*layout.row(j,k)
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
  const coat={...samples,mesh,closed:!!fine,count,position,radius,extrude,shade,bind,steps,fine,gpu,surface:core,
    get strainBackend(){return updateSlack?.backend??'off'},
    get strainFallbacks(){return updateSlack?.fallbacks??0}}
  cloth.userData.coat=coat
  return coat
}
