import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as T from 'three/webgpu'
import { attribute, float, normalViewGeometry, positionView, uniform, uv, vec2, vec3 } from 'three/tsl'
import { COURSES, SAMPLES, RELIEF_MM, createYarnRelief, yarnHeights } from '../materials/cashmere/yarn-relief.js'
import { LENGTH, WIDTH, MM } from '../materials/cashmere/dimensions.js'
import { PICKS, ENDS, THICKNESS } from '../materials/cashmere/loft.js'
import { generator } from '../materials/cashmere/cashmere.js'
import { clothShell } from '../src/shell.js'
import { selvedge } from '../src/selvedge.js'
import { backWindow } from '../materials/cashmere/shadow.js'
import { studioPosition, sun } from '../materials/cashmere/aperture.js'
import { Lens, DETAILS } from '../src/lens.js'
import { LOOP_SECONDS, poseAtTime } from '../src/timing.js'

const map=yarnHeights(),{width,height,data}=map.image
assert.equal(width,COURSES*SAMPLES)
assert.equal(height,width)
assert.equal(map.type,T.HalfFloatType)
assert.equal(map.wrapS,T.RepeatWrapping)
assert.equal(map.wrapT,T.RepeatWrapping)
assert(map.generateMipmaps&&map.minFilter===T.LinearMipmapLinearFilter)
assert(RELIEF_MM<THICKNESS/3)
assert(Math.abs(1/PICKS-.458)<.001&&Math.abs(1/ENDS-.459)<.001)
const texels=Float32Array.from(data,T.DataUtils.fromHalfFloat)
const mask=width-1
function sample(u,v,channel){
  const x=u*SAMPLES-.5,y=v*SAMPLES-.5
  const i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j
  const l=(i&mask)*4+channel,r=((i+1)&mask)*4+channel
  const s=(j&mask)*width*4,t=((j+1)&mask)*width*4
  return (texels[s+l]*(1-a)+texels[s+r]*a)*(1-b)+(texels[t+l]*(1-a)+texels[t+r]*a)*b
}
const {pivot,aperture}=map.userData
let open=0,gaps=0,difference=0
for(let j=0;j<COURSES;j++)for(let i=0;i<COURSES;i++){
  const over=(i-j+COURSES)%4<2
  assert(sample(i,j,2)*(over?1:-1)>.9,'The 2/2 repeat lost a crossing')
  assert(sample(i,j,0)>.7&&sample(i,j,1)>.7)
  assert.equal(sample(i,j,3),0)
  gaps+=sample(i+.5,j+.5,3)
}
assert(gaps/(COURSES*COURSES)>.5)
for(let i=0;i<texels.length;i+=4){
  const a=texels[i],b=texels[i+1],gap=texels[i+3]
  assert(a>0&&a<1&&b>0&&b<1&&gap>=0&&gap<=1)
  difference+=Math.abs(a-b)
  open+=gap
  if(gap>.95)assert(Math.max(a,b)<.15,'Through-gap filled on one face')
}
assert(difference/(width*height)>.1)
assert(Math.abs(open/(width*height)-aperture)<.0001)
assert(aperture>.025&&aperture<.075&&pivot>.56&&pivot<.73)
for(let i=0;i<width;i++)for(let c=0;c<4;c++){
  const x=i*width*4+c,y=i*4+c
  assert(Math.abs(texels[x]-texels[x+(width-1)*4])<.09)
  assert(Math.abs(texels[y]-texels[y+(height-1)*width*4])<.09)
}

// Compare the macro stride against a much finer first-hit search using
// the actual half-float tile, both faces and arbitrary azimuths. Deliberately
// omit grazing fade and mip blur for the most demanding high-slope case.
const random=generator(49),errors=[]
let traversed=0,missed=0
for(const nv of [.12,.19,.24,.30,.45,.6,.8,.95])for(let i=0;i<5000;i++){
  const u=random()*COURSES,v=random()*COURSES,phi=random()*Math.PI*2
  const extent=Math.sqrt(1-nv*nv)*nv/(nv*nv+.0144)*RELIEF_MM
  const x=extent*Math.cos(phi)*PICKS,y=extent*Math.sin(phi)*ENDS
  const reach=Math.hypot(x,y)
  const error=t=>1-t-sample(u+x*(1-pivot-t),v+y*(1-pivot-t),i%2)
  function trace(reference){
    const n=reference?512:Math.min(64,5+58*reach)
    let a=0,b=1,h=error(0),g=Infinity
    for(let j=0;j<Math.ceil(n);j++){
      const stride=reference?1/n:Math.min(1/(4+10*reach),Math.max(1/n,h/(1+4.2*reach)))
      const t=Math.min(1,a+stride),e=error(t)
      if(!reference)traversed++
      if(e<=0){b=t;g=e;break}
      a=t;h=e
    }
    assert(g<=0&&h>0&&a<b)
    for(let j=0;j<(reference?8:2);j++){
      const t=(a+b)/2,e=error(t)
      if(e>0){a=t;h=e}
      else{b=t;g=e}
    }
    return a+(b-a)*h/(h-g)
  }
  const delta=Math.abs(trace(true)-trace(false))*reach
  if(delta>.03)missed++
  errors.push(delta)
}
errors.sort((a,b)=>a-b)
const p99=errors[Math.floor(errors.length*.99)]
assert(p99<.001&&missed/errors.length<.0015)
console.log('2/2 twill',COURSES*COURSES,'crossings, aperture',aperture.toFixed(5),
  'macro reference rays',errors.length,'mean steps',(traversed/errors.length).toFixed(2),
  'p99 offset error in pitches',p99.toFixed(6),'over 0.03 pitch',missed)
map.dispose()

// Offline code generation only. These hooks replace the device's binding
// cache and feature query. This does not compile or render on a real GPU.
function shaders(mesh,camera=new T.PerspectiveCamera()){
  return [true,false].map(gl=>{
    const canvas={width:1,height:1,style:{},getContext(){return null}}
    const renderer=new T.WebGPURenderer({canvas,forceWebGL:gl})
    renderer._bindings=undefined
    renderer.hasFeature=()=>false
    const builder=new (gl?T.GLSLNodeBuilder:T.WGSLNodeBuilder)(mesh,renderer)
    builder.scene=new T.Scene()
    builder.camera=camera
    builder.build()
    return builder
  })
}

// Exercise the integrated graph with an inlay and a live pointer texture.
// A dependency through the hem colour or the sheet's density would quietly
// reintroduce the full view-ray march in several prepasses.
if(process.argv.includes('--passes')){
  const {createWeave}=await import('../materials/cashmere/weave.js')
  const {NapTrace}=await import('../src/nap-trace.js')
  const motif=new T.DataTexture(new Uint8Array(4*64*64).fill(33),64,64)
  const g=new T.PlaneGeometry(LENGTH,WIDTH,16,16)
  for(const [name,k] of [['studio',4],['horizon',2],['contact',1]]){
    g.setAttribute(name,new T.BufferAttribute(new Float32Array(17*17*k).fill(.5),k))
  }
  const material=createWeave(uniform(new T.Color(0xffffff)),new NapTrace(),motif,{mobile:true,shell:true})
  const root=new T.Mesh(g,material),coat=clothShell(root,16,16)
  const {backWindow:window,underlayer}=material.userData
  const camera=new T.PerspectiveCamera()
  const passes=[]
  const record={
    backend:{},getRenderTarget(){},setRenderTarget(){},getDrawingBufferSize:size=>size.set(1280,720),
    render(scene,eye){
      const mesh=scene.children.find(m=>m.geometry===g)
      if(mesh)passes.push([new T.Mesh(g,mesh.material),eye])
    }
  }
  window.render(record,root)
  underlayer.render(record,root,camera,new T.Color())
  assert.equal(passes.length,5)
  const usesTwill=b=>b.uniforms.fragment.filter(n=>n.node.value?.name?.includes('2/2 twill')).length
  for(const [mesh,eye] of passes)for(const b of shaders(mesh,eye))assert.equal(usesTwill(b),0)
  const update=selvedge(root,16,16)
  const bodies=shaders(coat.mesh,camera)
  const edges=shaders(root.children.at(-1),camera)
  const textures=stage=>stage.map(n=>n.node.value).filter(t=>t?.isTexture)
  for(const [i,b] of bodies.entries()){
    assert.equal(usesTwill(b),1)
    assert.equal(b.fragmentShader.match(/textureSampleGrad\(|textureGrad\(/g)?.length,4,'Four filtered scales share the same texture')
    const clothMaps=textures(b.uniforms.fragment)
    const edgeMaps=textures(edges[i].uniforms.fragment)
    const count=clothMaps.length
    assert(count<=16)
    assert.equal(edgeMaps.length,count)
    assert(clothMaps.every(t=>edgeMaps.includes(t)),'Divergent yarn lighting resources')
    assert.equal(textures(edges[i].uniforms.vertex).length,1)
    assert.equal(edges[i].vertexShader.match(/textureLoad\(|texelFetch\(/g)?.length,8)
    console.log(b.constructor.name,'body and selvedge shared texture count',count,'prepasses without POM',passes.length)
  }
  update.dispose()
  material.dispose()
}
for(const pom of [true,false]){
  const thread=createYarnRelief({
    rest:uv().mul(vec2(LENGTH,WIDTH)),patch:vec2(0),side:float(1),thickness:float(1),
    n:normalViewGeometry,v:positionView.negate().normalize(),k:vec3(-.75,.55,.48),r:vec3(.57,.64,-.89),pom
  })
  const material=new T.MeshBasicNodeMaterial()
  material.colorNode=vec3(thread.offset.add(thread.tilt),thread.coverage)
    .mul(thread.cavity).mul(thread.keyVisibility).mul(thread.rimVisibility).add(thread.over).add(thread.ridge)
  const mesh=new T.Mesh(new T.PlaneGeometry(),material)
  for(const {fragmentShader:code} of shaders(mesh)){
    const first=code.indexOf('if (')
    assert(first>0)
    assert(/dFdx|dpdx/.test(code.slice(0,first)))
    assert(!/dFdx|dFdy|dpdx|dpdy|fwidth/.test(code.slice(first)),'Derivative in varying control flow')
    assert.equal(code.match(/for \(/g)?.length??0,pom?1:0)
    assert.equal(code.includes('break;'),pom)
    assert.equal(code.match(/textureSampleLevel\(|textureLod\(/g)?.length,pom?17:5)
    assert(!/textureSample\(|\btexture\(/.test(code))
  }
  thread.dispose()
  material.dispose()
  mesh.geometry.dispose()
}

for(const [nx,ny] of [[144,72],[216,104]]){
  const stride=nx+1,count=stride*(ny+1)
  const core=new T.PlaneGeometry(LENGTH,WIDTH,nx,ny)
  // Like the simulation, lay rows from the bottom to the top.
  for(let i=0;i<count;i++)core.attributes.position.setY(i,-core.attributes.position.getY(i))
  for(const [name,n] of [['studio',4],['contact',1],['horizon',2]]){
    core.setAttribute(name,new T.BufferAttribute(new Float32Array(count*n).fill(n>1?.71:0),n))
  }
  const root=new T.Mesh(core,new T.MeshBasicNodeMaterial())
  const loft=new T.DataTexture(new Uint8Array(256*128*4).fill(128),256,128)
  const coat=clothShell(root,nx,ny,loft)
  root.material.userData.tile=loft
  const window=backWindow(sun,vec3(.7),float(1),nx===144)
  root.material.userData.backWindow=window
  root.material.colorNode=window.inAir(studioPosition()).mul(attribute('studio','vec4').z)
  const update=selvedge(root,nx,ny)
  const edge=root.children.at(-1),geometry=edge.geometry
  const camera=new T.PerspectiveCamera(35,16/9,.1,32)
  const lens={camera,screenHeight:1080}
  camera.position.set(0,-WIDTH/2,16)
  camera.updateMatrixWorld()
  coat.extrude()
  coat.shade()
  update(lens)
  assert(!edge.visible&&geometry.instanceCount===0)
  camera.fov=2*Math.atan(.5*(34/MM)/camera.aspect/16)*180/Math.PI
  camera.updateProjectionMatrix()
  update(lens)
  const turns=geometry.instanceCount
  assert(edge.visible&&turns>70&&turns<240)
  const picks=geometry.attributes.turn.array.slice(0,turns*4)
  const atlas=edge.material.userData.edgeAtlas.image
  assert.equal(atlas.width,stride)
  assert.equal(atlas.height,8)
  const vertex=Math.floor(nx/2)
  core.attributes.contact.setX(vertex,.012)
  coat.extrude()
  coat.shade()
  update(lens)
  assert.equal(geometry.instanceCount,turns)
  assert.deepEqual(geometry.attributes.turn.array.slice(0,turns*4),picks)
  for(let side=0;side<=1;side++)for(let x=0;x<=nx;x++){
    const front=side*ny*stride+x,back=front+count
    const turn=2*count+2*(nx+ny)+(side?2*nx+ny-x:x)
    for(const [row,id] of [[0,front],[1,back],[2,turn]])for(let i=0;i<3;i++){
      assert.equal(atlas.data[4*((4*side+row)*stride+x)+i],coat.position[id*3+i])
    }
  }
  assert(coat.radius[vertex]*2<.85*coat.thickness[vertex])
  for(const {vertexShader:code,uniforms} of shaders(edge)){
    assert.equal(code.match(/textureLoad\(|texelFetch\(/g)?.length,8)
    assert.equal(uniforms.fragment.filter(n=>n.node.value?.isRenderTargetTexture).length,2)
  }
  camera.position.y=WIDTH/2
  camera.updateMatrixWorld()
  update(lens)
  assert(geometry.instanceCount>70&&geometry.attributes.turn.getY(0)===1)
  if(process.argv.includes('--loop'))await loop(root,coat,edge,update,nx,ny)
  update.dispose()
  window.dispose()
  assert(!root.children.includes(edge))
  console.log('Selvedge',nx,ny,'visible crowns over 34 mm',turns,'vertices per crown',geometry.attributes.position.count)
}

// Keep the actual 34 mm camera on its target for 30 seconds. An independent
// projection of every centre on both edges checks for overly eager culling.
async function loop(root,coat,edge,update,nx,ny){
  const {instance:{exports:wind}}=await WebAssembly.instantiate(
    await readFile(new URL('../public/wind.wasm',import.meta.url)),{env:{abort(){throw Error('WASM abort')}}})
  const stride=nx+1,n=stride*(ny+1),total=Math.floor(LENGTH*MM*PICKS)
  const ptr=wind.__new(n*12,1),nrm=wind.__new(n*12,1)
  const pos=new T.BufferAttribute(new Float32Array(wind.memory.buffer,ptr,n*3),3)
  root.geometry.setAttribute('position',pos)
  root.geometry.setAttribute('normal',new T.BufferAttribute(new Float32Array(wind.memory.buffer,nrm,n*3),3))
  const camera=new T.PerspectiveCamera(35,16/9,.1,32)
  const lens=new Lens(camera,root,nx,ny)
  lens.resize(1920,1080)
  lens.inspect=DETAILS.find(s=>s.name==='edge').inspect
  lens.zoom=lens.aim=2.65
  const geom=edge.geometry,tags=geom.attributes.turn
  const seen=new Uint8Array(total*2),mvp=new T.Matrix4(),at=new T.Vector3(),p=new T.Vector3()
  let initial,visible=0,low=Infinity,high=0
  const timings=[]
  for(let frame=0;frame<=LOOP_SECONDS*60;frame++){
    const t=poseAtTime(frame/60)
    const cue=wind.shape(ptr,nx,ny,t,0,0)
    wind.normals(ptr,nrm,nx,ny)
    coat.extrude()
    lens.compose(1/60,cue,0,0)
    const begin=performance.now()
    update(lens)
    timings.push(performance.now()-begin)
    assert(edge.visible)
    const count=geom.instanceCount
    low=Math.min(low,count)
    high=Math.max(high,count)
    if(!frame)initial=tags.array.slice(0,4*count)
    if(frame===LOOP_SECONDS*60)assert.deepEqual(tags.array.slice(0,4*count),initial)
    seen.fill(0)
    for(let i=0;i<count;i++){
      const id=Math.floor(tags.getX(i))+tags.getY(i)*total
      assert(!seen[id])
      seen[id]=1
    }
    mvp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(root.matrixWorld)
    for(let side=0;side<2;side++)for(let i=0;i<total;i++){
      const x=(i+.5)*nx/(LENGTH*MM*PICKS),a=Math.floor(x),k=side*ny*stride+a
      at.fromBufferAttribute(pos,k).lerp(p.fromBufferAttribute(pos,k+1),x-a).applyMatrix4(mvp)
      if(Math.abs(at.x)>1||Math.abs(at.y)>1)continue
      visible++
      assert(seen[i+side*total],'Missing an on-screen weft at frame '+frame)
    }
  }
  assert(visible>timings.length*30)
  timings.sort((a,b)=>a-b)
  const us=q=>Math.round(1000*timings[Math.floor(q*timings.length)])
  console.log(nx,ny,timings.length,'poses, on-screen centres',visible,'submitted crowns',low,high,
    'CPU selection and upload preparation in µs, median',us(.5),'p95',us(.95))
}
