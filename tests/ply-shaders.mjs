// Offline source generation, not a device benchmark. Binding and sample
// counts apply to the isolated ply evaluator with all three lobes consumed.
import assert from 'node:assert/strict'
import * as T from 'three/webgpu'
import { uv,vec3 } from 'three/tsl'
import { evaluatePlyScattering } from '../materials/cashmere/optics/ply-scattering.js'
import { plyStorageBilinear } from '../materials/cashmere/optics/ply-storage.js'
import { plyAtlas } from '../materials/cashmere/optics/ply-data.js'
import { opticalAtlas,prepareAtlas } from '../materials/cashmere/optics/optical-atlas.js'
import balance from '../materials/cashmere/optics/balance-table.json' with {type:'json'}

const sizes=[]
function source(mode,lobes,direct,multi){
  const gl=mode==='glsl'
  const canvas={width:1,height:1,style:{},getContext(){return null}}
  const renderer=new T.WebGPURenderer({canvas,forceWebGL:gl})
  renderer._bindings=undefined
  renderer.hasFeature=()=>false
  const m=new T.MeshBasicNodeMaterial()
  const wi=vec3(uv(),.1).normalize(),wo=vec3(uv(),.9).normalize()
  const a=evaluatePlyScattering({wi,wo,h:uv().x,multi,lobes,
    sigmaA:direct?vec3(.05,.5,5):null,lookup:mode==='storage'?plyStorageBilinear:undefined})
  const r=a.surfaceReflection.mul(a.surfaceFraction)
    .add(a.higherReflection.mul(a.surfaceFraction.oneMinus()))
  m.colorNode=direct?a.reflection.mul(r).add(a.transmission.mul(a.higherTransmission)).add(a.clear):
    vec3(r,a.higherTransmission,a.surfaceFraction)
  const mesh=new T.Mesh(new T.PlaneGeometry(),m)
  const b=new (gl?T.GLSLNodeBuilder:T.WGSLNodeBuilder)(mesh,renderer)
  b.scene=new T.Scene()
  b.camera=new T.PerspectiveCamera()
  b.build()
  const s=b.fragmentShader
  const lookupCount=2*(lobes+1)+2+(direct?9:0)
  const count=re=>(s.match(re)??[]).length
  assert(!/NaN|Infinity/.test(s))
  if(mode==='storage'){
    assert.equal(count(/var<storage, read>/g),1)
    assert.equal(count(/textureSample/g),0)
    assert.equal(count(/pashminaPlyBilinear\( vec2/g),lookupCount)
    assert.equal(count(/\.value\[ /g),4)
    assert.equal(count(/unpack2x16float/g),8)
    assert.match(s,/\.y \* 1024u \) \+ \w+\.x/)
    assert.match(s,/vec2<u32>\( 1023u, 110u \)/)
  }else{
    assert.equal(count(gl?/textureLod\(/g:/textureSampleLevel\(/g),lookupCount)
    assert.equal(count(gl?/uniform .*?sampler2D /g:/texture_2d<f32>/g),1)
    assert.equal(count(/var<storage/g),0)
  }
  if(multi)sizes.push({mode,lobes,direct,lookupCount,sourceChars:s.length})
  m.dispose()
  mesh.geometry.dispose()
}
for(const mode of ['storage','wgsl','glsl'])for(const lobes of [2,4,8])
  for(const direct of [false,true])for(const multi of [true,false])source(mode,lobes,direct,multi)

// Check exact half bits after the common atlas packer has also installed
// adjacent regions. No per-row assumption about the shared atlas stride.
prepareAtlas({active:true,asg:true,table:'texture',balanced:true,wave:true,diffraction:true})
const map=opticalAtlas(),local=plyAtlas()
assert.equal(map.generateMipmaps,false)
assert.equal(map.minFilter,T.LinearFilter)
for(let i=0;i<local.height;i++){
  const a=4*i*map.image.width,b=4*i*local.width
  assert.deepEqual(map.image.data.subarray(a,a+4*local.width),local.data.subarray(b,b+4*local.width))
}
const bits=new Uint16Array(Uint8Array.from(atob(balance.half),x=>x.charCodeAt(0)).buffer)
for(let i=0;i<balance.h;i++){
  const a=4*(310+i)*map.image.width,b=4*i*balance.w
  assert.deepEqual(map.image.data.subarray(a,a+4*balance.w),bits.subarray(b,b+4*balance.w))
}
console.table(sizes)
