import assert from 'node:assert/strict'
import { Quaternion, Vector3 } from 'three/webgpu'
import { gridIndices } from '../engine/geometry.js'
import { createFabricSurface } from '../engine/surface.js'
import { createFabricConstruction } from '../engine/construction.js'
import { cutDistances } from '../engine/edge-distance.js'
import { yarnFields } from '../materials/cashmere/fields.js'

const near=(a,b)=>assert(Math.abs(a-b)<1e-4, a+' != '+b)
const mesh={
  positions:[7,2,0, 8,2,0, 7,2.5,0, 8,2.5,0],
  // Tiling and a translated print cannot become false optical edges.
  uv:[18,-4, 14,-4, 18,9, 14,9],
  grain:[0,0,1000,0,0,500,1000,500],
  indices:gridIndices(1,1)
}
const s=createFabricSurface(mesh),skin=createFabricConstruction(s,{hem:1.5})
const a=skin.geometry.attributes
const side=a.skinSide.array.slice()
const cuts=cutDistances(s,skin)
const f=yarnFields(s,skin)
assert.equal(a.edgeMM.data,a.skinSide.data,'exceeded the eight vertex buffer budget')
for (let i=0;i<skin.source.length;i++) {
  near(a.skinSide.getX(i),side[i])
  for (let j=0;j<4;j++)near(a.edgeMM.getComponent(i,j),cuts[4*skin.source[i]+j])
}
const distance=(b,c,t)=>Math.min(...[0,1,2,3].map(j=>
  (1-t)*a.edgeMM.getComponent(b,j)+t*a.edgeMM.getComponent(c,j)))
near(distance(0,1,.5),0)
near(distance(1,2,.5),250)
near(distance(1,2,.01),5)
assert(a.slack.array.every(x=>x===0))

// A quarter turn, a translation and then a warp-only compression.
s.setMotion({sample(t,rest,out){
  for(let i=0;i<out.length;i+=3){
    out[i]=-rest[i+1]
    out[i+1]=3
    out[i+2]=(rest[i]-7)*(1-.06*t)
  }
}})
f.shape()
assert(a.slack.array.every(x=>x===0))
assert(a.horizon.array.every(x=>x===1))
s.sample(1)
f.shape()
assert(a.slack.getX(0)>.98 && a.slack.getY(0)===0)
f.irradiance(new Vector3(0,1,0), new Vector3(0,-1,0), new Quaternion())
for(let i=0;i<skin.source.length;i++){
  for (const attr of [a.slack,a.studio,a.horizon]) for(let j=0;j<attr.itemSize;j++)
    near(attr.getComponent(i,j),attr.getComponent(skin.source[i],j))
}
skin.dispose()
s.dispose()

// An annulus has both an interior and an exterior cut. The centre ring
// must not be classified as either one, even at textile scale.
const positions=[], indices=[], n=32
for(let j=0;j<3;j++)for(let i=0;i<n;i++){
  const x=(i/n)*Math.PI*2, r=.09+.008*j
  positions.push(r*Math.cos(x),r*Math.sin(x),0)
  if(j<2){
    const u=j*n+i, v=j*n+(i+1)%n
    indices.push(u,u+n,v, v,u+n,v+n)
  }
}
const ring=createFabricSurface({positions,indices})
const hem=createFabricConstruction(ring)
assert.equal(hem.paths.length,2)
const mm=cutDistances(ring,hem)
for(let i=0;i<3*n;i++){
  const d=Math.min(...mm.subarray(4*i,4*i+4))
  if(i>=n && i<2*n)assert(d>7.8 && d<8.1)
  else near(d,0)
}
hem.dispose()
ring.dispose()

const solid=createFabricSurface({positions:[0,0,0, 1,0,0, 0,1,0, 0,0,1],
  indices:[0,2,1, 1,2,3, 2,0,3, 0,1,3]})
const closed=createFabricConstruction(solid)
assert.equal(closed.paths.length,0)
assert(cutDistances(solid,closed).every(x=>x>32))
closed.dispose()
solid.dispose()
console.log('Yarn fields, translated cut, signed rim, physical taper, hole, closed surface and strain passed')
