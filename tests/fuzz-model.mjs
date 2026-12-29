import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import * as T from 'three/webgpu'
import { float, vec3 } from 'three/tsl'
import { fixture, buildShader } from './fuzz-fixture.mjs'
import { LENGTH, WIDTH, MM } from '../materials/cashmere/dimensions.js'
import { poseAtTime, SOURCE_SECONDS, LOOP_SECONDS } from '../src/timing.js'
import { lineMM, linePhase, FIBRE_MM } from '../materials/cashmere/optics/fuzz-lines.js'
import { resolvedFuzz } from '../materials/cashmere/optics/fuzz-share.js'
import velocity from '../materials/cashmere/optics/fuzz-flow.json' with {type:'json'}
import fit from '../materials/cashmere/optics/fuzz-coefficients.json' with {type:'json'}

const dir=process.argv.find(v=>v.startsWith('--out='))?.slice(6)||
  join(tmpdir(),'pashmina-raywave','traces','fuzz')
const save=process.argv.includes('--save')
if(save)await mkdir(dir,{recursive:true})
const hash=v=>createHash('sha256').update(v).digest('hex')
const wasm=await readFile(new URL('../public/wind.wasm',import.meta.url))
assert.equal(hash(wasm),velocity.source,'Drape changed: regenerate fuzz-flow.json')
const data=Buffer.from(velocity.base64,'base64')
assert.equal(hash(data),velocity.sha256)
assert.equal(data.byteLength,(velocity.cols+1)*(velocity.rows+1)*velocity.frames*3)
if(process.argv.includes('--swatch'))assert.equal(hash(await readFile(join(dir,'swatch.json'))),fit.sha256)
const results={phase:{},width:{},grids:[]}

// Independent polar quadrature. The phase is measured per solid angle,
// so there is no extra backing-plane cosine.
let integral=0,reciprocity=0,minimum=Infinity,maximum=0
for(const gain of [.45,1])for(let a=0;a<=12;a++){
  const u=a/6-1
  let sum=0
  const polar=128,azi=40
  for(let j=0;j<polar;j++)for(let i=0;i<azi;i++){
    const v=(j+.5)*2/polar-1
    const lv=u*v+Math.sqrt((1-u*u)*(1-v*v))*Math.cos((i+.5)*2*Math.PI/azi)
    const p=linePhase(u,v,lv,gain)
    sum+=p
    minimum=Math.min(minimum,p);maximum=Math.max(maximum,p)
    reciprocity=Math.max(reciprocity,Math.abs(p-linePhase(v,u,lv,gain)))
  }
  integral=Math.max(integral,Math.abs(sum/(polar*azi)-1))
}
assert(minimum>0&&maximum<2&&integral<1e-5&&reciprocity<1e-14)
results.phase={integral,reciprocity,minimum,maximum}
for(const kind of ['body','down','turn']){
  let before=0,jump=0,peak=0
  for(let j=0;j<=4096;j++){
    const px=.004*500**(j/4096)
    const alpha=lineMM(px,kind)*px/FIBRE_MM
    assert(alpha>=before-1e-14&&alpha<.25)
    jump=Math.max(jump,Math.abs(alpha-before))
    peak=Math.max(peak,alpha)
    before=alpha
  }
  assert(jump<.001)
  assert.equal(lineMM(.004,kind),0)
  results.width[kind]={jump,peak}
}
const vec=()=>new T.Vector3()
const shaderStats=(mesh,gl,wind,kind,shared)=>{
  const b=buildShader(mesh,gl)
  const vertex=b.vertexShader,fragment=b.fragmentShader
  const field=b.uniforms.vertex.find(u=>u.type==='buffer')
  const clock=b.uniforms.vertex.find(u=>u.type==='vec3')?.node.value
  const textures=k=>b.uniforms[k].filter(u=>u.node.value?.isTexture)
  assert.equal(!!field,wind)
  assert.equal(!!clock,wind)
  if(wind)assert.equal(field.node.value.byteLength,2*(velocity.cols+1)*(velocity.rows+1)*16)
  assert.equal(textures('vertex').length,2)
  assert.equal(textures('fragment').length,4)
  assert.equal(textures('fragment').filter(u=>u.node.value.isRenderTargetTexture).length,2)
  const varying=kind==='panel'?'vNapFibre':'vBrimFibre'
  assert(vertex.includes(varying)&&fragment.includes(varying))
  assert(!/NaN|Infinity/.test(vertex+fragment))
  if(kind==='panel'){
    assert.equal(Object.keys(mesh.geometry.attributes).length,wind?8:7)
    assert.equal(vertex.includes('napFlutter'),wind)
    assert.equal(vertex.match(/textureLoad\(|texelFetch\(/g)?.length,shared?9:6)
    assert.match(vertex,/mix\( \w+\.xy, \w+\.zw, napBary\.z \)/)
  }
  const stats={kind,backend:gl?'GLSL':'WGSL',wind,streams:Object.keys(mesh.geometry.attributes).length,
    vertexTextures:textures('vertex').length,fragmentTextures:textures('fragment').length,
    vertexBytes:vertex.length,fragmentBytes:fragment.length,uniformBytes:field?.node.value.byteLength??0}
  return {stats,clock,flow:field?.node.array}
}

function checkRest(legacy,current,count){
  const g=current.panel.geometry,old=legacy.panel.geometry
  const a=g.attributes,b=old.attributes
  for(const name of ['position','napA','napB','napC','napUV','napFlutter','napJoints'])
    assert.deepEqual(a[name].array,b[name].array)
  assert.equal(g.instanceCount,count)
  assert.equal(g.index.count,18)
  assert.equal(g.attributes.position.count,10)
  assert.equal(current.rim.geometry.index.count,12*2*16)
  let relative=0,minimum=Infinity,maximum=0
  const p=vec(),q=vec(),x=vec(),y=vec(),z=vec(),w=vec()
  for(let i=0;i<count;i++){
    for(let d=0;d<3;d++)assert.equal(a.napBary.array[4*i+d],b.napBary.array[4*i+d])
    x.fromBufferAttribute(a.napA,i)
    y.fromBufferAttribute(a.napB,i)
    z.fromBufferAttribute(a.napC,i)
    p.set(0,0,0)
    let length=0
    for(let j=1;j<=9;j++){
      w.fromBufferAttribute(a.position,j)
      q.copy(x).multiplyScalar(w.x).addScaledVector(y,w.y).addScaledVector(z,w.z)
      length+=q.distanceTo(p)
      p.copy(q)
    }
    minimum=Math.min(minimum,length*MM);maximum=Math.max(maximum,length*MM)
    relative=Math.max(relative,Math.abs(length/a.napBary.getW(i)-1))
  }
  assert(relative<2e-7&&minimum>0)
  return {relative,minMM:minimum,maxMM:maximum}
}

async function checkSupport(nx,ny,site,current){
  const {instance:{exports:api}}=await WebAssembly.instantiate(wasm,{env:{abort(){throw Error('Wind aborted')}}})
  const n=(nx+1)*(ny+1)
  const p=api.__new(n*12,1),normal=api.__new(n*12,1)
  const attr=site.root.geometry.attributes
  attr.position.array=new Float32Array(api.memory.buffer,p,3*n)
  attr.normal.array=new Float32Array(api.memory.buffer,normal,3*n)
  const {napBary:b,napJoints:j,napUV:uv}=current.panel.geometry.attributes
  const {coat}=site,tex=current.update.atlas.image.data
  const f=Math.fround,weights=new Float64Array(3),ids=new Uint32Array(3)
  let maxRootMM=0,maxUvMM=0
  const times=[[0,0,0],[7.4,0,1],[8.35,.3,.4],[12.54,1,0],[3.98,0,1]]
  for(const [time,flight,detail] of times){
    api.shape(p,nx,ny,time,flight,detail)
    api.normals(p,normal,nx,ny)
    if(time===3.98)attr.contact.array.fill(.012,Math.floor(n*.45),Math.floor(n*.55))
    coat.extrude();coat.shade()
    const coords=coat.surface.attributes.uv
    for(let i=0;i<current.update.count;i++){
      const u=b.getX(i),v=b.getY(i),face=b.getZ(i),w=f(1-f(u+v))
      assert(u>=0&&v>=0&&w>=-1e-6)
      weights[0]=1-u-v;weights[1]=u;weights[2]=v
      ids[0]=j.getX(i);ids[1]=j.getY(i);ids[2]=j.getZ(i)
      let gap=0
      for(let d=0;d<3;d++){
        const read=k=>tex[16*ids[k]+4*face+d]
        const visible=f(f(f(read(0)*w)+f(read(1)*u))+f(read(2)*v))
        let expected=0
        for(let k=0;k<3;k++)expected+=weights[k]*coat.position[3*(ids[k]+face*coat.count)+d]
        gap+=(visible-expected)**2
      }
      maxRootMM=Math.max(maxRootMM,MM*Math.sqrt(gap))
      let dx=-uv.getX(i),dy=-uv.getY(i)
      for(let k=0;k<3;k++){dx+=weights[k]*coords.getX(ids[k]);dy+=weights[k]*coords.getY(ids[k])}
      maxUvMM=Math.max(maxUvMM,MM*Math.hypot(dx*LENGTH,dy*WIDTH))
    }
  }
  assert(maxRootMM<.0003&&maxUvMM<.0003)
  return {poses:times.length,maxRootMM,maxUvMM}
}

function checkTime(current,state){
  const lens={camera:new T.PerspectiveCamera(65,16/9,.1,32),screenHeight:1080,flight:0,detail:1}
  lens.camera.position.z=16
  const tint=new T.Color(0x495f6f),shape=current.panel.geometry
  const snapshot=()=>[...state.clock.toArray(),...state.flow.flatMap(v=>v.toArray())]
  const at=(t,held=false)=>current.update(tint,t,lens,held)
  at(0)
  assert.equal(shape.instanceCount,current.update.base)
  lens.camera.fov=.86;lens.camera.updateProjectionMatrix()
  at(0)
  assert.equal(shape.instanceCount,current.update.count)
  const first=snapshot()
  const samples=[]
  for(let i=0;i<=LOOP_SECONDS*60;i++){
    const time=poseAtTime(i/60),start=performance.now()
    at(time)
    const ms=performance.now()-start
    if(i>=120)samples.push(ms)
    if(i%150===0){
      const still=snapshot()
      at(time)
      assert.deepEqual(snapshot(),still)
    }
  }
  assert.deepEqual(snapshot(),first)
  at(SOURCE_SECONDS)
  assert.deepEqual(snapshot(),first)
  at(14.91,true)
  assert(state.flow.every(v=>v.lengthSq()===0))
  current.update.breeze(.27)
  const isolated=snapshot()
  current.update.recouple(7.4,.27)
  at(7.4)
  const resumed=snapshot()
  // The CPU handoff uses a + (b-a) at age zero. Compare exactly the
  // uploaded f32 values for this join, then all f64 values during pause.
  assert.deepEqual(Float32Array.from(resumed),Float32Array.from(isolated),'Jump leaving wind-only plate')
  at(7.4)
  assert.deepEqual(snapshot(),resumed,'Paused release drifted')
  for(let i=1;i<=1800;i++)at((7.4+i/120)%15)
  const joined=snapshot()
  at(7.4)
  const final=snapshot()
  const error=Math.max(...joined.map((x,i)=>Math.abs(x-final[i])))
  assert(error<1e-10&&state.flow.some(v=>v.lengthSq()>0))
  for(const attr of Object.values(shape.attributes))assert.equal(attr.version,0)
  samples.sort((a,b)=>a-b)
  return {poses:1801,handoffError:error,updateMedianMs:samples[Math.floor(.5*samples.length)],
    updateP95Ms:samples[Math.floor(.95*samples.length)]}
}

for(const [nx,ny] of [[144,72],[216,104]]){
  const site=fixture(nx,ny)
  const old=site.attach(undefined),both=site.attach({fuzz:true}),still=site.attach({fuzz:true},false)
  const count=nx*179,stats={nx,ny,count,builds:[]}
  assert.equal(both.update.count,count)
  assert.equal(both.update.uploadBytes,0)
  stats.rest=checkRest(old,both,count)
  stats.support=await checkSupport(nx,ny,site,both)
  let state
  for(const gl of [false,true])for(const [wind,app] of [[true,both],[false,still]]){
    for(const kind of ['panel','rim']){
      const built=shaderStats(app[kind],gl,wind,kind,true)
      stats.builds.push(built.stats)
      if(wind&&!gl&&kind==='panel')state=built
    }
  }
  stats.cycle=checkTime(both,state)
  for(const a of [old,both,still])a.dispose()
  site.dispose()
  results.grids.push(stats)
}

// Visibility ablations leave both submitted topologies and the original
// geometry intact. A black source uses the full shader, not hidden lines.
const proxy=fixture(24,8,false)
for(const [opts,visible] of [[{representation:'geometry'},true],[{representation:'both'},true],
  [{representation:'statistical'},false],[{representation:'none'},false],[{debug:'fibreShare'},false],
  [{black:true},true],[{blackCloth:true},true]]){
  const sample=proxy.attach({fuzz:true,...opts})
  for(const obj of [sample.panel,sample.rim])assert.equal(obj.material.visible,visible)
  for(const gl of [true,false]){
    if(opts.black)assert.equal(buildShader(sample.panel,gl).uniforms.fragment
      .filter(u=>u.node.value?.isRenderTargetTexture).length,0)
    else if(visible)shaderStats(sample.panel,gl,true,'panel',false)
  }
  sample.dispose()
}
for(const representation of ['geometry','statistical','both','none']){
  const parts=resolvedFuzz({coverage:float(.39),nv:float(.47),side:float(1),edgeMM:float(.03),
    density:float(.95),representation})
  const material=new T.MeshBasicNodeMaterial()
  material.colorNode=vec3(parts.resolved,parts.geometric,parts.remaining)
  const probe=new T.Mesh(proxy.root.geometry,material)
  for(const gl of [true,false]){
    const builder=buildShader(probe,gl)
    assert.equal(builder.uniforms.fragment.filter(u=>u.node.value?.isTexture).length,0)
    assert.equal(builder.fragmentShader.includes('smoothstep('),['geometry','both'].includes(representation))
  }
  material.dispose()
}
proxy.dispose()
if(save)await writeFile(join(dir,'model.json'),JSON.stringify(results,null,2)+'\n')
console.log('Fibre phase, integration and reciprocity',results.phase)
for(const {nx,ny,count,rest,support,cycle,builds} of results.grids){
  console.log(nx+'×'+ny,count,'roots',builds.length,'shader builds',{rest,support,cycle})
}
