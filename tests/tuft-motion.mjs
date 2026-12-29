import assert from 'node:assert/strict'
import * as T from 'three/webgpu'
import { fixture, buildShader } from './fuzz-fixture.mjs'
import { tipCells, groups, ends, segments } from '../src/loose-tufts.js'
import { opticalSettings } from '../materials/cashmere/optics/config.js'
import { pileAir } from '../materials/cashmere/optics/tuft-motion.js'
import { creaseField, originalCreases, keptCreases } from '../materials/cashmere/optics/crease-relief.js'
import { LENGTH, WIDTH, MM } from '../materials/cashmere/dimensions.js'
import { SOURCE_SECONDS as period } from '../src/timing.js'

const settings=query=>opticalSettings(new URLSearchParams(query),true)
for(const query of ['geometry=0','stream=0','round=0','surfacePile=0','fuzz=0',
  'coat=none','coat=geometry','coat=statistical','pileTips=0','probe=depth','debug=coverage'])
  assert.equal(settings(query).pileTips,false,query)
assert(settings('').pileTips && settings('').tuftWind && settings('').softCreases)
assert(settings('tuftWind=0').pileTips && !settings('tuftWind=0').tuftWind)
assert.equal(settings('softCreases=0').softCreases,false)

const site=fixture(40,16)
const {root,coat}=site
const tile=root.material.userData.tile=new T.DataArrayTexture(new Uint8Array(8),1,1,2)
const air=root.material.userData.pileAir=pileAir()
root.material.userData.optics=settings('')
const run=site.attach(root.material.userData.optics)
const {update,panel}=run
const tips=update.tips.strands,shape=tips.geometry
assert.equal(tips.parent,panel)
assert.equal(shape.attributes.position.count,groups*ends*(segments+1))
assert.equal(shape.index.count,groups*ends*segments*2)
assert(shape.isInstancedBufferGeometry)
for(let g=0;g<groups;g++){
  const p=shape.attributes.position
  const base=g*ends*(segments+1)
  const distinct=new Set()
  for(let i=base;i<base+ends*(segments+1);i++){
    assert.equal(p.getY(base),p.getY(i))
    assert.equal(p.getZ(base),p.getZ(i))
    assert(Math.abs(p.getX(i)-i%(segments+1)/segments)<1e-6)
    distinct.add(shape.attributes.tipStrand.getX(i))
  }
  assert.equal(distinct.size,ends)
}

// Read the clock that actually drives the long hair vertex shader.
let longClock
for(const gl of [false,true]){
  const vs=buildShader(tips,gl).uniforms.vertex.map(n=>n.node.value)
  assert(vs.includes(air.clock.value)&&vs.includes(coat.gpu.atlas)&&vs.includes(site.trace.texture))
  const b=buildShader(panel,gl)
  const inputs=b.uniforms.vertex.map(n=>n.node.value)
  assert(inputs.includes(air.clock.value))
  const clock=inputs.find(v=>v?.isVector3)
  assert(clock)
  if(longClock)assert.equal(clock,longClock)
  longClock=clock
}
const tint=new T.Color(0xffffff),camera=new T.PerspectiveCamera(35,16/9,.01,64)
const lens={camera,screenHeight:1080}
function count(z,x=0){
  camera.position.set(x,0,z)
  camera.updateMatrixWorld()
  update(tint,1,lens,true)
  assert.equal(tips.visible,shape.instanceCount>0)
  return shape.instanceCount
}
assert.equal(count(16),0)
assert.equal(count(.45,12),0)
const partial=count(.45)
assert(partial>0&&partial%2===0)
const snapshot=shape.attributes.tipLock.array.slice(0,partial*4)
lens.screenHeight=60000
const total=count(15)
assert(total>partial&&total%2===0)
const {tipKnots:k,tipBasis:b,tipLock:r}=shape.attributes
const areaMM=LENGTH*WIDTH*MM*MM
const density=total/2*groups/areaMM
assert(density>.19&&density<.22)
for(let i=0;i<total;i+=2){
  assert(k.getW(i)===0&&k.getW(i+1)===1)
  for(const component of ['getX','getY','getZ'])assert.equal(k[component](i),k[component](i+1))
  assert(b.getX(i)*b.getW(i)-b.getZ(i)*b.getY(i)>0)
  assert(r.getZ(i)!==r.getZ(i+1))
}
// Culling and reverse input winding must not reshuffle the roots.
const copy=coat.surface.clone(),idx=copy.index.array,reverse=new T.InstancedBufferGeometry()
for(let i=0;i<idx.length;i+=3)[idx[i+1],idx[i+2]]=[idx[i+2],idx[i+1]]
assert.equal(tipCells(copy,reverse)(root,lens),total)
for(const name of ['tipKnots','tipBasis','tipLock'])
  assert.deepEqual(reverse.attributes[name].array,shape.attributes[name].array)
copy.dispose()
reverse.dispose()
lens.screenHeight=1080
assert.equal(count(.45),partial)
assert.deepEqual(shape.attributes.tipLock.array.slice(0,partial*4),snapshot)

const angle=(x,y)=>Math.atan2(Math.sin(x-y),Math.cos(x-y))
const held=period-.13,drifting=4.31
update(tint,held,lens,true)
const still=longClock.clone()
const locked=air.clock.value.clone()
update.tuftBreeze(drifting)
const gust=air.clock.value.clone()
assert(Math.abs(angle(gust.x,locked.x))>.5)
assert(still.equals(longClock))
assert(air.flow.data.every(d=>d.lengthSq()===0))
update.tuftBreeze(drifting+period)
assert(gust.clone().sub(air.clock.value).length()<1e-10)
update.recouple(held,drifting,true)
for(let i=0;i<=1200;i++){
  const now=(held+i/120)%period
  update.breeze(now)
  assert(Math.abs(angle(longClock.x,still.x+2*Math.PI*i/120/period))<1e-10)
  if(!i)assert(air.clock.value.clone().sub(gust).length()<1e-10)
}
assert(Math.abs(angle(air.clock.value.x,longClock.x))<1e-10)
assert.equal(air.clock.value.w,1)
shape.dispose()
tips.material.dispose()
tile.dispose()
run.dispose()
site.dispose()

// Compare the encoded field in material coordinates. This measures
// potential inclination under compression, never percent of screen area.
function pressedArea(old,sparse=false){
  const {sample,w,h,count:marks}=creaseField(old,sparse)
  let count=0,energy=0
  const v=i=>Math.round(127*sample[i]/Math.sqrt(1+sample[i]**2))/127
  for(let i=0;i<sample.length;i+=4){
    const x=v(i)+(v(i+2)+v(i+3))*Math.SQRT1_2
    const y=v(i+1)+(v(i+2)-v(i+3))*Math.SQRT1_2
    const l=x*x+y*y
    const d=(old?.343:.168)*Math.sqrt(l/(1+l*(old?.83:2.4)))
    if(d>.05)count++
    energy+=d*d
  }
  return {marks,coverage:count/(w*h),rms:Math.sqrt(energy/(w*h))}
}
const now=pressedArea(false),old=pressedArea(true),previous=pressedArea(false,true)
assert.equal(old.marks,originalCreases)
assert.equal(old.marks,1380)
assert.equal(previous.marks,272)
assert.equal(now.marks,keptCreases)
assert.equal(now.marks/old.marks,.4)
assert(now.coverage>previous.coverage&&now.rms>previous.rms)
assert(Math.abs(now.coverage/old.coverage-.4)<.02)
assert(now.coverage>.08&&now.coverage<old.coverage*.45)
assert(now.rms>0&&now.rms<old.rms*.5)
console.log(JSON.stringify({groups,ends,segments,partial,total,density,old,previous,now}))
