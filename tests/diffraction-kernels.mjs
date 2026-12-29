import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import * as T from 'three/webgpu'
import { float, positionView, uv, vec2, vec3 } from 'three/tsl'
import { diffractionKernel, diffractedWindow } from '../materials/cashmere/optics/diffraction-kernel.js'
import { DIFFRACTION_ROW, writeDiffractionAtlas } from '../materials/cashmere/optics/diffraction-data.js'
import reference from './diffraction-reference.json' with { type:'json' }

const width=256,data=new Uint16Array(width*840*4)
writeDiffractionAtlas(data,width)
const mix=(a,b,t)=>a+(b-a)*t
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0)
const sat=t=>Math.min(1,Math.max(0,t))
const smooth=x=>sat(x)**2*(3-2*sat(x))
const mean=arr=>arr.reduce((a,b)=>a+b,0)/arr.length
const errors=arr=>({mae:mean(arr.map(Math.abs)),rms:Math.sqrt(mean(arr.map(v=>v*v))),
  max:Math.max(...arr.map(Math.abs))})
const at=(x,y,c)=>T.DataUtils.fromHalfFloat(data[4*((y+DIFFRACTION_ROW)*width+x)+c])
function read(x,y){
  const u=Math.floor(x),v=Math.floor(y)
  const row=(j,c)=>mix(at(u,j,c),at(u+1,j,c),x-u)
  return [0,1,2,3].map(c=>mix(row(v,c),row(v+1,c),y-v))
}

// Read the production half table. Lengths in this reader are micrometres.
function kernel({widthUM,offsetUM,beam,edgeUM,wo}){
  const [u,v]=widthUM.map((size,i)=>{
    if(!beam)return read(64+127*sat(Math.log(size/2)/Math.log(100)),1)
    const d=Math.abs(offsetUM[i])
    return read(63*sat((size/2+d)/20),63*sat((size/2-d)/20))
  })
  const edge=read(64+127*sat(edgeUM/20),0)
  const near=edgeUM===null
  const components=near?
    [[u[0],v[0],(1-u[2])*(1-v[2])],[u[1],v[0],u[2]*(1-v[2])],
      [u[0],v[1],(1-u[2])*v[2]],[u[1],v[1],u[2]*v[2]]]:
    [[edge[0],edge[1],1]]
  assert(Math.abs(components.reduce((s,c)=>s+c[2],0)-1)<1e-12)
  const slope=(i,s)=>Math.sqrt(1+(wo[i]/Math.max(.15,Math.abs(wo[1])))**2)*s
  const sigma=[slope(0,near?u[3]:edge[0]),slope(2,near?v[3]:edge[1])]
  return {components,sigma}
}

function windowSignal(sample,{wi,sourceRad},undiffracted=false){
  const wo=sample.wo,r2=sourceRad**2,cos=-dot(wi,wo)
  const gate=smooth(-wi[1]*wo[1]/.015)*smooth((cos+.1)/.15)
  if(undiffracted)return gate*Math.exp(-(1-cos)/r2)
  const {components}=kernel(sample)
  const [x,,z]=wo
  const [u,,v]=wi.map((c,i)=>(c+cos*wo[i])*Math.sqrt(2/Math.max(.01,1+cos)))
  // Independent 2x2 covariance inversion before the algebraic
  // simplification used by the GPU.
  return gate*components.reduce((sum,[sx,sz,p])=>{
    const a=r2*(1-x*x)+sx*sx,b=-r2*x*z,d=r2*(1-z*z)+sz*sz
    const det=a*d-b*b
    const distance=(d*u*u-2*b*u*v+a*v*v)/det
    return sum+p*r2*Math.abs(wo[1])/Math.sqrt(det)*Math.exp(-distance/2)
  },0)
}

// A Gaussian patch on the rear layer is an angular probe independent of
// the analytic light route. This isolates the five-point image stencil.
function imageSignal(sample,{wi,sourceRad}){
  const {wo}=sample,{sigma}=kernel(sample)
  const evaluate=w=>Math.exp((dot(w,wi)-1)/sourceRad**2)
  let result=evaluate(wo.map(x=>-x))/3
  for(const i of [0,2]){
    const axis=[0,-wo[i]/wo[1],0]
    axis[i]=1
    const angle=Math.sqrt(3)*sigma[i/2]
    for(const sign of [-1,1]){
      const ray=wo.map((v,j)=>-v*Math.cos(angle)+sign*axis[j]/Math.hypot(...axis)*Math.sin(angle))
      result+=evaluate(ray)/6
    }
  }
  return result
}

assert(reference.fourierMaxErrorUM<1e-9)
assert(reference.doubling.every(([,flux,response])=>flux<1e-5&&response<1e-5))
const zeros=[100,50,20,10].map(size=>Math.asin(.55/size)*180/Math.PI)
assert(zeros.every((v,i)=>Math.abs(v-[.32,.63,1.58,3.15][i])<.006))
const disk=[]
let previous=.5
for(let i=0;i<128;i++){
  const [sx,sz,leak,norm]=read(i+64,0)
  assert(sx>0&&sz>0&&leak>=0&&leak<=previous)
  previous=leak
  let integral=0
  // ASG has a cosine factor. Integrate radially in the projected disk.
  for(let k=0;k<2048;k++){
    const phi=2*Math.PI*(k+.5)/2048
    const mu=.5*((Math.cos(phi)/sx)**2+(Math.sin(phi)/sz)**2)
    integral+=-Math.expm1(-mu)/(2*mu)
  }
  disk.push(integral*norm*2*Math.PI/2048-1)
}
assert.equal(previous,0)
assert(errors(disk).max<.002)
for(let x=0;x<64;x++)for(let y=0;y<64;y++){
  const a=read(x,y),b=read(y,x)
  assert.deepEqual(a,b)
  assert(a[0]>0&&a[1]>=a[0]&&a[2]>=0&&a[2]<=1&&a[3]>0)
}
// Each photon is assigned to one branch of the same clear budget.
let maxBlendStep=0
for(const survival of [0,.17,.9,1])for(const resolved of [0,.5,1]){
  let last=0
  for(let i=-250;i<=2100;i++){
    const d=i/100
    const edge=smooth(d/2)*2*read(64+127*sat(d/20),0)[2]*survival*resolved
    const gap=1-edge
    assert(gap>=0&&edge>=0&&edge<=survival)
    assert(Math.abs(1-(gap+edge)*(1/3+4/6))<1e-14)
    if(d<0||d>=20||resolved===0||survival===0)assert.equal(edge,0)
    maxBlendStep=Math.max(maxBlendStep,Math.abs(edge-last))
    last=edge
  }
}
assert(maxBlendStep<.01)

const groups={},centres=[],rotation=[]
for(const [index,sample] of reference.cases.entries()){
  if(sample.nm!==550)continue
  const kind=sample.edgeUM!==null?'edge':sample.beam?'beam':'sinc'
  const rotated={...sample,widthUM:sample.widthUM.toReversed(),offsetUM:sample.offsetUM.toReversed(),
    wo:sample.wo.toReversed()}
  for(const p of sample.probes){
    const actual=windowSignal(sample,p)
    assert(actual>=0&&actual<=1+1e-10)
    assert.equal(windowSignal(sample,{...p,wi:sample.wo}),0)
    if(kind!=='edge')rotation.push(actual-windowSignal(rotated,{...p,wi:p.wi.toReversed()}))
    const key=kind+' '+p.sourceRad
    const group=groups[key]??={light:[],image:[],direct:[]}
    group.light.push(actual-p.response)
    group.image.push(imageSignal(sample,p)-p.response)
    group.direct.push(windowSignal(sample,p,true)-p.response)
    if(p.deltaRad===0)centres.push({index,kind,source:p.sourceRad,ref:p.response,fit:actual})
  }
}
assert(errors(rotation).max<1e-10)
const metrics=Object.fromEntries(Object.entries(groups).map(([k,g])=>[k,
  Object.fromEntries(Object.entries(g).map(([c,e])=>[c,errors(e)]))]))
for(const [key,m] of Object.entries(metrics)){
  assert(m.light.max<(key.startsWith('edge')?.07:.04),key+' angular fit')
  assert(m.light.mae<m.direct.mae&&m.image.mae<m.direct.mae,key+' vs direct transmission')
}
console.table(Object.entries(metrics).map(([k,m])=>({kind:k,lightMAE:m.light.mae,lightMax:m.light.max,
  fiveTapMAE:m.image.mae,straightMAE:m.direct.mae})))

// This only generates source. Browser pipeline validation is reported separately.
const generated=[]
for(const forceWebGL of [true,false])for(const mode of ['sinc','beam','direct']){
  const material=new T.MeshBasicNodeMaterial()
  const wi=vec3(.1,-.95,.3).normalize(),wo=positionView.normalize()
  const kernel=mode==='direct'?null:diffractionKernel({mode,wo,gapWidthMM:vec2(.02,.04),
    offsetMM:uv().mul(.01),edgeDistanceMM:float(.001),missed:.65})
  material.colorNode=vec3(diffractedWindow({kernel,wi,wo}),kernel?kernel.offset:vec2(0))
  const mesh=new T.Mesh(new T.PlaneGeometry(),material)
  const renderer=new T.WebGPURenderer({forceWebGL,canvas:{width:1,height:1,style:{}}})
  renderer._bindings=undefined
  renderer.hasFeature=()=>false
  const builder=renderer.backend.createNodeBuilder(mesh,renderer)
  builder.scene=new T.Scene()
  builder.camera=new T.PerspectiveCamera()
  builder.build()
  const code=builder.fragmentShader
  const reads=code.match(/textureSampleLevel\(|textureLod\(/g)?.length??0
  assert.equal(reads,mode==='direct'?0:3)
  assert(!/dFdx|dFdy|dpdx|dpdy|fwidth|NaN|Infinity/.test(code))
  generated.push({mode,forceWebGL,reads})
  material.dispose()
  mesh.geometry.dispose()
}
const result={metrics,centres,rotation:errors(rotation),edgeASGDisk:errors(disk),
  maxBlendStep,zeros,generated}
if(process.argv.includes('--report'))writeFileSync(process.argv[process.argv.indexOf('--report')+1],
  JSON.stringify(result,null,2)+'\n')
