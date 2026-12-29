import assert from 'node:assert/strict'
import { Vector3, PerspectiveCamera } from 'three/webgpu'
import { opticalSettings, chooseOptics } from '../materials/cashmere/optics/config.js'
import { makeReturnKernel, surroundLayers } from '../materials/cashmere/optics/bounce.js'
import { coveLight, wallLight, wallProjection } from '../materials/cashmere/optics/surround.js'
import { apertureMap, flaggedSlit, shaft, lightFrame, shaftFrame } from '../materials/cashmere/aperture.js'
import { reliefPairs, reliefSettings } from './relief-pairs.js'
import { pairQuery } from './optical-pairs.js'

const settings=q=>opticalSettings(new URLSearchParams(q),true)
const current=settings('')
assert(current.atelier && current.softCreases && !current.sparseFolds)
assert.equal(current.centroid,true)
assert.equal(surroundLayers(current),2)
assert.equal(surroundLayers(settings('surround=invalid')),2)
assert.equal(surroundLayers(settings('lighting=daylight')),null)
const roomPairs=reliefPairs.filter(p=>p.key==='surround')
assert.equal(roomPairs.length,3)
for(const [i,pair] of roomPairs.entries()){
  const a=pairQuery(pair,0),b=pairQuery(pair,1)
  assert.deepEqual(reliefSettings(pair,a),{})
  const v=settings(a)
  assert.deepEqual(v,{...current,surround:['previous','open','single'][i]})
  assert.deepEqual(settings(b),current)
  assert.equal(surroundLayers(v),[null,0,1][i])
  assert.equal(surroundLayers(chooseOptics(v,{textures:8,storage:0})),surroundLayers(v))
}
for(const size of [13,24]){
  const points=makeReturnKernel(size)
  assert.equal(points.length,size)
  for(let i=0;i<2;i++){
    assert(Math.abs(points.reduce((n,p)=>n+p[i],0))<1e-10)
    const moment=points.reduce((n,p)=>n+p[i]*p[i],0)/size
    assert(moment>.6 && moment<1.22)
  }
}
assert.deepEqual(settings('edgeSampling=center'),{...current,centroid:false})
const former=settings('lighting=daylight&folds=sparse&edgeSampling=center')
assert.equal(former.centroid,false)
for(const choice of [current,former]){
  const reduced=chooseOptics(choice,{textures:8,storage:0})
  assert.equal(reduced.variant,'legacy')
  for(const key of ['atelier','softCreases','sparseFolds','centroid'])assert.equal(reduced[key],choice[key])
}
assert(!former.atelier && former.sparseFolds)
for(const pair of reliefPairs.filter(({key})=>['lighting','folds'].includes(key))){
  const a=pairQuery(pair,0),b=pairQuery(pair,1)
  assert.deepEqual(reliefSettings(pair,a),{})
  const changed=pair.key==='lighting'?{atelier:false}:{sparseFolds:true}
  assert.deepEqual(settings(b),current)
  assert.deepEqual(settings(a),{...current,...changed})
}

// Two profiles share an unchanged diffuse opening. Both grid axes
// refer to the studio, independent of clock, dye and swatch coordinates.
const size=192
const prev=apertureMap(size),now=apertureMap(size,true)
const p=prev.image.data,q=now.image.data
let delta=0
for(let i=0;i<size*size;i++){
  const x=((i%size+.5)/size-.5)*10,y=((Math.floor(i/size)+.5)/size-.5)*10
  const value=flaggedSlit(x,y)
  assert(value>=0&&value<=1)
  assert.equal(q[2*i],p[2*i])
  assert.equal(p[2*i+1],Math.round(255*shaft(x,y)))
  assert.equal(q[2*i+1],Math.round(255*value))
  delta+=Math.abs(p[2*i+1]-q[2*i+1])
}
assert(delta>1e4)
assert(flaggedSlit(0,0)>.65)
assert(flaggedSlit(0,.7)>flaggedSlit(.7,0)*4)
for(const project of [lightFrame,shaftFrame]){
  const lens={near:1,portrait:0,flight:0,detail:0,study:0}
  assert.deepEqual(project(lens),project({...lens,time:19.25,dye:1}))
}
prev.dispose()
now.dispose()

// Camera motion moves the projected surround. Intersect reference
// points on the studio wall, then recover them from screen coordinates.
const camera=new PerspectiveCamera(28,1,.01,100)
const cloth={position:new Vector3(-.42,.31,1.22)}
for(const aspect of [9/16,16/9,2.4])for(const fov of [3,14,31]){
  camera.position.set(.09,.3,6.1)
  camera.aspect=aspect
  camera.fov=fov
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  const plane=wallProjection({camera,cloth})
  for(const [x,y] of [[-4,.6],[.3,-.3],[2.8,.12]]){
    const ndc=new Vector3(x,y,-5.4).add(cloth.position).project(camera)
    assert(Math.abs(plane.x+.5*ndc.x*plane.z-x)<1e-6)
    assert(Math.abs(plane.y-.5*ndc.y*plane.w-y)<1e-6)
  }
}
const light=wallLight(-5,0),shadow=wallLight(0,0)
assert(light[1]>shadow[1]*5)
assert(light[0]>light[1] && light[1]>light[2])
for(let y=-10;y<=10;y++)for(let x=-14;x<=14;x++){
  assert(coveLight(x,y).every(v=>Number.isFinite(v)&&v>0&&v<1))
  assert(wallLight(x,y).every(v=>Number.isFinite(v)&&v>=0&&v<2))
}
console.log(JSON.stringify({delta,light,shadow}))
