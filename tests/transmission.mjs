import assert from 'node:assert/strict'
import * as T from 'three/webgpu'
import { writeFileSync } from 'node:fs'
import { loftMap } from '../materials/cashmere/loft.js'
import { LENGTH,WIDTH } from '../materials/cashmere/dimensions.js'
import { clothShell } from '../src/shell.js'
import { medium,vertical,horizontal,layers,depthMM as D,reversal } from '../materials/cashmere/optics/transport.js'
import { palette } from '../materials/cashmere/optics/pigments.js'
import { launch,stratify } from './optical-photons.mjs'

// One layer = one entry. Raycast the real shell triangles on both sides.
// Compare the physical result to the old centre-sheet ray, including an
// explicit two-sided control that deliberately counts both intersections.
const nx=24,ny=12,geo=new T.PlaneGeometry(LENGTH,WIDTH,nx,ny)
for(let i=0;i<geo.attributes.position.count;i++){
  const pos=geo.attributes.position
  pos.setY(i,-pos.getY(i))
  const uv=geo.attributes.uv
  uv.setY(i,1-uv.getY(i))
}
for(let i=0,a=geo.index.array;i<a.length;i+=3)[a[i+1],a[i+2]]=[a[i+2],a[i+1]]
const obj=new T.Mesh(geo)
const skin=clothShell(obj,nx,ny,loftMap(null,true))
skin.extrude()
skin.shade()
const hits=[]
let maxError=0
const outputs=[],seed=4311
for(let count=1;count<=4;count++){
  const root=new T.Group()
  const cap=new T.MeshBasicMaterial({side:T.FrontSide})
  const both=new T.MeshBasicMaterial({side:T.DoubleSide})
  for(let i=0;i<count;i++){
    for(const [g,m] of [[geo,both],[skin.mesh.geometry,cap],[skin.mesh.geometry,both]]){
      const patch=new T.Mesh(g,m)
      patch.position.z=i*.05
      root.add(patch)
    }
  }
  root.updateMatrixWorld()
  for(const s of [-1,1])for(const tilt of [0,.48,1.1]){
    const c=Math.cos(tilt),v=new T.Vector3(Math.sin(tilt),0,-s*c)
    const origin=new T.Vector3(.19461,.33002,.04).addScaledVector(v,-1)
    const ray=new T.Raycaster(origin,v)
    const n=[0,1,2].map(k=>ray.intersectObjects(root.children.filter((x,i)=>i%3===k)).length)
    assert.deepEqual(n,[count,count,2*count])
    const tau=.74*D/c
    const record=layers(tau,0,true)
    assert(Math.abs(record.C**n[1]-Math.exp(-count*tau))<1e-12)
    assert(Math.abs(record.T**n[1]-Math.exp(-count*tau))<1e-12)
    hits.push({count,s,tilt,counts:n,T:Math.exp(-count*tau),ifDouble:Math.exp(-2*count*tau)})
  }
  // A 4.5% common aperture. For shifted sheets choose pairwise disjoint
  // apertures. Integrate the exact area of each resulting ray class.
  const gap=.045
  for(const colour of ['natural','madder','indigo'])for(let c=0;c<3;c++){
    const p=palette[colour]
    const a=p.sigmaA[c]*D,b=p.sigmaS[c]*D*reversal
    const values=[],truth=[]
    for(let i=0;i<=count;i++){
      values.push(i===0?medium(0,0,1):vertical(values[i-1],layers(a,b,true)))
      const photon=launch(Array.from({length:i},()=>stratify(a,b,true)).flat(),
        72000,seed+1711*i+59*outputs.length+179*c)
      maxError=Math.max(maxError,Math.abs(values[i].T-photon.T),Math.abs(values[i].R-photon.R),
        Math.abs(values[i].R+values[i].T+photon.A-1))
      truth.push(photon)
    }
    const aligned=horizontal([[gap,values[0]],[1-gap,values[count]]])
    const shifted=horizontal([[gap*count,values[count-1]],[1-gap*count,values[count]]])
    assert(shifted.C<=aligned.C+1e-11)
    if(count>1)assert(shifted.C<aligned.C)
    assert(Math.abs(aligned.C-(gap+(1-gap)*Math.exp(-count*(a+b/reversal))))<1e-12)
    outputs.push({c,count,colour,closed:values[count],truth:truth[count],aligned,shifted})
  }
}
assert(maxError<.01)
console.log(JSON.stringify({rays:hits.length,comparisons:outputs.length,maxError}))
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify({hits,seed,rays:72000,maxError,outputs},null,2)+'\n')
