import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as T from 'three/webgpu'
import { float,vec3 } from 'three/tsl'
import { nap,gpuNap } from '../src/fringe.js'
import { weights } from '../src/nap-curve.js'
import { NapTrace } from '../src/nap-trace.js'
import { LENGTH,WIDTH,MM } from '../materials/cashmere/dimensions.js'
import { clothShell } from '../src/shell.js'
import { loftMap } from '../materials/cashmere/loft.js'
import { backWindow } from '../materials/cashmere/shadow.js'
import { sun } from '../materials/cashmere/aperture.js'
import { poseAtTime,presentationTime,SOURCE_SECONDS,LOOP_SECONDS } from '../src/timing.js'

const {instance:{exports:wasm}}=await WebAssembly.instantiate(
  await readFile(new URL('../public/wind.wasm',import.meta.url)),
  {env:{abort(){throw Error('WASM abort')}}})
const vec=()=>new T.Vector3()
const tint=new T.Color(0x495f6f)

// Generate actual r188 source without a display, device or optional features.
// This checks shader stages and resource wiring. Driver execution is a
// separate browser test, as is GPU timing.
function shader(hairs,update,trace,motif,wind=true) {
  let clock
  for(const forceWebGL of [true,false]){
    const renderer=new T.WebGPURenderer({forceWebGL,canvas:{width:640,height:480}})
    renderer._bindings=undefined // no live renderer cache
    renderer.hasFeature=()=>false
    if(forceWebGL)renderer.backend.extensions=new Set()
    const builder=renderer.backend.createNodeBuilder(hairs,renderer)
    builder.scene=new T.Scene()
    builder.camera=new T.PerspectiveCamera()
    builder.build()
    const vs=builder.vertexShader, fs=builder.fragmentShader
    const inputs=builder.uniforms.vertex.map(n=>n.node.value)
    const colour=builder.uniforms.fragment.map(n=>n.node.value)
    assert(inputs.includes(update.atlas)&&inputs.includes(trace.texture))
    assert(!colour.includes(update.atlas)&&colour.includes(motif))
    assert.equal(colour.filter(t=>t?.isRenderTargetTexture).length,2,'Missing a light blocker')
    assert.equal(vs.match(forceWebGL?/texelFetch\(/g:/textureLoad\(/g)?.length,6)
    assert.match(vs,/mix\( \w+\.xy, \w+\.zw, napBary\.z \)/,'Trace channels must follow the selected skin')
    assert(vs.includes('napBary')&&vs.includes('vNapSurface')&&fs.includes('vNapSurface'))
    assert.equal(vs.includes('napFlutter'),wind)
    clock=inputs.find(v=>v?.isVector3)
    assert.equal(!!clock,wind)
  }
  return clock
}

// Independent scalar estimate of local tip motion on a fixed sheet.
// Use the actual vertex uniforms, atlas frame and static per-strand data.
function tip(rest,seed,gain,frame,clock,hx=0,hy=0){
  const {sin,cos,exp,abs,min,max}=Math
  const {root:{x,y,z},t,b,n,smooth}=frame
  const {x:p,y:wind,z:slope}=clock
  const a=3*p-.47*y+.32*z
  const c=7*p-1.06*y-.58*x+.41*z+.64*cos(p-.8*z)
  const d=11*p-1.92*y+.92*x+.6*z+.28*sin(4*p+.6*x)
  const cx=x-.74*sin(a)-.22*sin(c), cz=z-.94*cos(a-.6)-.4*sin(p)
  const core=exp(-.38*cx*cx-.20*cz*cz)
  const u=max(.46,min(1.65,wind+(.052*z-.126*y)*slope))
  const swirl=.74+.26*u
  const air=new T.Vector3(
    swirl*(.75*cos(a)+.71*cos(c)-.38*sin(d)-.37*core*cz),
    1.04+.75*(u-1)+core*u*(2.9-.17*y+.67*sin(c))+.54*cos(d)+.41*sin(a),
    swirl*(.85*sin(a)+.48*sin(c+.6)+.46*cos(d)+.43*core*cx))
  const v=air.dot(n), pressure=v*abs(v)/(5+v*v)
  const wave=19*p+seed-3.4*y-.48, flutter=sin(wave)+.42*cos(31*p-2*seed)
  const touch=min(1,Math.hypot(hx,hy)), free=gain*(1-touch)
  const reach=rest.length(), drag=.021/(1+.18*air.length()), ripple=.0075*min(air.length(),4)
  const sign=Math.sign(rest.z)
  const tilt=rest.x*t.dot(smooth)+rest.y*b.dot(smooth)
  const dz=rest.z+sign*max(0,min(.00024,-2*sign*tilt-abs(rest.z)))
  return new T.Vector3(
    rest.x+reach*(.36*hx+free*(drag*air.dot(t)+ripple*cos(wave))),
    rest.y+reach*(.36*hy+free*(drag*air.dot(b)+ripple*flutter)),
    dz*(1-.65*touch)*(1+free*(.19*pressure*sign+.062*flutter))
  ).setLength(reach)
}

function bench(cpu,gpu){
  const samples=[[],[]]
  for(let i=-16;i<96;i++)for(const [j,update] of [cpu,gpu].entries()){
    const start=performance.now()
    update(tint,i/60)
    const dt=performance.now()-start
    if(i>=0)samples[j].push(dt)
  }
  for(const [j,values] of samples.entries()){
    values.sort((a,b)=>a-b)
    console.log(j?'Atlas pack':'CPU reference','median/p95 ms',values[48].toFixed(3),values[91].toFixed(3))
  }
}

function check(nx,ny){
  const count=(nx+1)*(ny+1), geometry=new T.PlaneGeometry(LENGTH,WIDTH,nx,ny)
  const ptr=wasm.__new(count*12,1), norm=wasm.__new(count*12,1)
  const horizon=wasm.__new(count*8,1), studio=wasm.__new(count*16,1)
  const bind=(name,address,size)=>geometry.setAttribute(name,
    new T.BufferAttribute(new Float32Array(wasm.memory.buffer,address,count*size),size))
  bind('position',ptr,3)
  bind('normal',norm,3)
  bind('horizon',horizon,2)
  bind('studio',studio,4)
  const contact=new Float32Array(count)
  geometry.setAttribute('contact',new T.BufferAttribute(contact,1))
  const index=geometry.index.array
  for(let i=0;i<index.length;i+=3)[index[i+1],index[i+2]]=[index[i+2],index[i+1]]
  const mesh=new T.Mesh(geometry), trace=new NapTrace()
  const motif=new T.DataTexture(new Uint8Array([60,80,12,255]),1,1)
  mesh.material.userData.loft=loftMap(null,nx===144)
  mesh.material.userData.backWindow=backWindow(sun,vec3(1),float(1),nx===144)
  const coat=clothShell(mesh,nx,ny)
  coat.bind(wasm,studio)
  const place=nap(mesh,nx,ny,trace,motif), cpu=mesh.children.at(-1).geometry.attributes
  const update=gpuNap(mesh,nx,ny,trace,motif), hairs=mesh.children.at(-1)
  const {napJoints:joints,napBary:bary,napUV,napCoverage,napFlutter,position}=hairs.geometry.attributes
  const atlas=update.atlas.image.data, n=update.count
  const clock=shader(hairs,update,trace,motif)
  assert.equal(n,nx===144?11952:17928)
  assert.equal(position.count,n*4)
  assert.equal(hairs.geometry.index.count,n*6)
  assert.deepEqual(napUV.array,cpu.napUV.array)
  assert.deepEqual(napCoverage.array,cpu.napCoverage.array)
  assert.equal(atlas.byteLength,update.uploadBytes)
  const before=cpu.position.array.byteLength+cpu.napLight.array.byteLength
  assert(update.uploadBytes<before*.42)
  const still=gpuNap(mesh,nx,ny,trace,motif,{wind:false})
  shader(mesh.children.at(-1),still,trace,motif,false)
  assert.deepEqual(mesh.children.at(-1).geometry.attributes.position.array,position.array)
  const frame={root:vec(),t:vec(),b:vec(),n:vec(),smooth:vec()}
  const a=vec(),b=vec(),c=vec()
  function readRoot(i){
    const u=bary.getX(i), v=bary.getY(i), side=4*bary.getZ(i), s=joints.getW(i)
    const ia=joints.getX(i)*8+side, ib=joints.getY(i)*8+side, ic=joints.getZ(i)*8+side
    const f=Math.fround,w=f(1-f(u+v))
    const at=k=>f(f(f(atlas[ia+k]*w)+f(atlas[ib+k]*u))+f(atlas[ic+k]*v))
    frame.root.set(at(0),at(1),at(2))
    a.fromArray(atlas,ia)
    frame.t.copy(b.fromArray(atlas,ib)).sub(a).normalize().multiplyScalar(s)
    frame.n.crossVectors(frame.t,c.fromArray(atlas,ic).sub(a)).normalize().multiplyScalar(s)
    frame.b.crossVectors(frame.n,frame.t)
    return at(3)
  }
  let gap=0, maxLightError=0
  const poses=[[0,0,0],[7.78,1,0],[8.35,.3,.4],[3.98,0,1]]
  if(process.argv.includes('--loop')){
    const cycle=Array.from({length:LOOP_SECONDS*60},(_,i)=>[poseAtTime(i/60),0,0])
    poses.unshift(...cycle)
  }
  for(const [time,flight,detail] of poses){
    if(time===3.98)contact.fill(.012,Math.floor(count*.45),Math.floor(count*.55))
    wasm.shape(ptr,nx,ny,time,flight,detail)
    wasm.normals(ptr,norm,nx,ny)
    coat.extrude()
    wasm.horizons(ptr,norm,horizon,nx,ny,studio)
    coat.shade()
    place(tint)
    update(tint,time)
    still(tint,time)
    assert.deepEqual(still.atlas.image.data,atlas)
    for(let i=0;i<position.count;i+=4){
      const light=readRoot(i)
      gap=Math.max(gap,frame.root.distanceTo(a.fromBufferAttribute(cpu.position,i))*MM)
      maxLightError=Math.max(maxLightError,Math.abs(Math.min(1,light)-cpu.napLight.getW(i)))
      assert(frame.n.dot(a.fromBufferAttribute(cpu.napLight,i))>0,'Wrong triangle winding')
      assert.equal(napCoverage.getX(i+3),0)
      assert.equal(position.getX(i)**2+position.getY(i)**2+position.getZ(i)**2,0)
      for(let j=1;j<=3;j++){
        assert.equal(position.getZ(i+j)<0,!!bary.getZ(i),'Hair penetrates root face')
        assert.equal(joints.getX(i+j),joints.getX(i))
        assert.equal(bary.getZ(i+j),bary.getZ(i))
      }
    }
  }
  assert(gap<.001&&maxLightError<.0041)
  const cue=time=>{ update(tint,time);return clock.clone() }
  const start=cue(0), first=cue(4.125)
  cue(9.75)
  assert.deepEqual(first,cue(4.125))
  assert.deepEqual(first,cue(19.125))
  assert.deepEqual(start,cue(15))
  assert.deepEqual(start,cue(poseAtTime(LOOP_SECONDS)))
  const prior=cue(poseAtTime(LOOP_SECONDS-1/60)), next=cue(poseAtTime(1/60))
  for(const back of [false,true]){
    trace.stroke({x:.5,y:.5},.11,0,true,back)
    trace.step(1/60)
    update(tint,4.125)
    const {width,height,data}=trace.texture.image
    let affected=0
    for(let i=0;i<position.count;i+=4){
      const u=napUV.getX(i), v=napUV.getY(i)
      const k=4*(Math.floor(u*width)+width*Math.floor(v*height))
      if(!data[k+2*bary.getZ(i)])continue
      assert.equal(!!bary.getZ(i),back)
      assert(Math.hypot((u-.5)*LENGTH,(v-.5)*WIDTH)<.23)
      affected++
    }
    assert(affected>0)
    assert.deepEqual(atlas,still.atlas.image.data,'A trace moved the anchors on a fixed sheet')
    for(let j=0;j<60;j++)trace.step(1/60)
    assert(!trace.active&&data.every(x=>!x))
  }
  const rest=vec(), tipMotion=[]
  const axis=slot=>vec().fromArray(atlas,8*slot).sub(a.fromArray(atlas,8*slot+4))
  let seam=0
  for(let i=0;i<position.count;i+=4){
    readRoot(i)
    const u=bary.getX(i),v=bary.getY(i)
    frame.smooth.copy(axis(joints.getX(i))).multiplyScalar(1-u-v)
      .addScaledVector(axis(joints.getY(i)),u).addScaledVector(axis(joints.getZ(i)),v).normalize()
    rest.fromBufferAttribute(position,i+3)
    const at=(time,lean=0)=>tip(rest,napFlutter.getX(i),napFlutter.getY(i),frame,time,lean)
    const lifted=at(first), pressed=at(first,.89)
    assert(Math.abs(lifted.length()-rest.length())<1e-9)
    assert(Math.abs(pressed.length()-rest.length())<1e-9)
    assert(Math.abs(pressed.z)<Math.abs(lifted.z)&&pressed.z*rest.z>0)
    const calm=tip(rest,napFlutter.getX(i),0,frame,first)
    tipMotion.push(lifted.distanceTo(calm)*MM)
    seam=Math.max(seam,at(prior).add(at(next)).addScaledVector(at(start),-2).length()*MM)
  }
  tipMotion.sort((a,b)=>a-b)
  const median=tipMotion[n/2], p95=tipMotion[Math.floor(n*.95)]
  assert(median>.001&&median<.04&&p95<.16&&seam<.002)
  for(const a of Object.values(hairs.geometry.attributes))assert.equal(a.version,0,'Per-strand upload')
  console.log(nx+'×'+ny,poses.length,'poses,',n,'roots, upload bytes',before,'→',update.uploadBytes,
    'root error mm',gap.toFixed(7),'light error',maxLightError.toFixed(5),
    'estimated median/p95 tip drift mm',median.toFixed(5),p95.toFixed(5),'seam Δ² mm',seam.toFixed(7))
  // At the 99th frame of the isolated film, let the air run for five
  // seconds. Compare a raw clock reset with one continuous 60 Hz step,
  // excluding camera motion and any motion of the supporting triangles.
  const heldSeconds=presentationTime(7.4)+99/30
  const clothPose=poseAtTime(heldSeconds)
  contact.fill(0)
  wasm.shape(ptr,nx,ny,clothPose,0,1)
  wasm.normals(ptr,norm,nx,ny)
  coat.extrude()
  wasm.horizons(ptr,norm,horizon,nx,ny,studio)
  coat.shade()
  const airPose=poseAtTime(heldSeconds+5)
  const old=cue(airPose)
  const free=cue(poseAtTime(heldSeconds+5+1/60))
  const nextPose=poseAtTime(heldSeconds+1/60)
  const reset=cue(nextPose)
  update.recouple(clothPose,airPose)
  const continued=cue(nextPose)
  const jumps=[[],[],[]]
  for(let i=0;i<position.count;i+=4){
    readRoot(i)
    const u=bary.getX(i),v=bary.getY(i)
    frame.smooth.copy(axis(joints.getX(i))).multiplyScalar(1-u-v)
      .addScaledVector(axis(joints.getY(i)),u).addScaledVector(axis(joints.getZ(i)),v).normalize()
    rest.fromBufferAttribute(position,i+3)
    const sample=c=>tip(rest,napFlutter.getX(i),napFlutter.getY(i),frame,c)
    const start=sample(old)
    for(const [k,c] of [reset,free,continued].entries())jumps[k].push(start.distanceTo(sample(c))*MM)
  }
  const delta95=jumps.map(ds=>ds.sort((a,b)=>a-b)[Math.ceil(.95*n)-1])
  assert(delta95[2]<.005&&delta95[2]<1.25*delta95[1])
  console.log(nx+'×'+ny,'fixed roots, release P95 mm (reset / free / continued)',...delta95.map(x=>x.toFixed(6)))
  // The delivered path uses nine connected segments, a separate short
  // undercoat and a compact, instanced vertex buffer. Exercise those
  // exact shader variants alongside the original four-point comparison.
  const strands=gpuNap(mesh,nx,ny,trace,motif,{wind:true,underfur:true,curves:true})
  const rendered=mesh.children.at(-1), shape=rendered.geometry, streams=shape.attributes
  const cueActual=shader(rendered,strands,trace,motif)
  const frozen=gpuNap(mesh,nx,ny,trace,motif,{wind:false,underfur:true,curves:true})
  shader(mesh.children.at(-1),frozen,trace,motif,false)
  assert.equal(strands.count,nx*179)
  assert.equal(strands.base,n)
  assert.equal(shape.instanceCount,strands.count)
  assert.equal(shape.index.count,18)
  assert.equal(streams.position.count,10)
  assert.equal(Object.keys(streams).length,8)
  for(const [i,expected] of [[0,[0,0,0]],[3,[1,0,0]],[6,[0,1,0]],[9,[0,0,1]]]){
    assert.deepEqual(vec().fromBufferAttribute(streams.position,i).toArray().map(x=>x+0),expected)
  }
  for(let i=0;i<=900;i++) {
    const [p,q,r]=weights(i/900)
    assert(Math.abs((p+2*q+3*r)/3-i/900)<1e-10,'Non-uniform tip delay')
  }
  for(let i=0;i<strands.count;i++){
    const face=streams.napBary.getZ(i)
    const u=streams.napBary.getX(i),v=streams.napBary.getY(i)
    assert(u>=0&&v>=0&&u+v<=1.000001)
    const sign=face?-1:1
    const a=streams.napA,b=streams.napB,c=streams.napC
    assert.equal(c.getW(i)<0,i>=n)
    for(let j=1;j<=9;j++){
      const [p,q,r]=weights(j/9)
      assert((p*a.getZ(i)+q*b.getZ(i)+r*c.getZ(i))*sign>0,'Curve crosses the supporting face')
    }
    if(i>=n)continue
    for(const [j,offset] of [a,b,c].entries()){
      assert.equal(offset.getX(i),position.getX(4*i+j+1))
      assert.equal(offset.getY(i),position.getY(4*i+j+1))
      assert.equal(offset.getZ(i),position.getZ(4*i+j+1))
    }
    assert.equal(streams.napUV.getX(i),napUV.getX(i*4))
    assert.equal(streams.napUV.getY(i),napUV.getY(i*4))
    assert.equal(streams.napFlutter.getX(i),napFlutter.getX(i*4))
    assert.equal(streams.napFlutter.getY(i),napFlutter.getY(i*4))
    assert.equal(face,bary.getZ(i*4))
    assert.equal(u,bary.getX(i*4))
    assert.equal(v,bary.getY(i*4))
  }
  const cam=new T.PerspectiveCamera(65,16/9,.1,32)
  cam.position.z=16
  strands(tint,0,{camera:cam,screenHeight:1080})
  assert.equal(shape.instanceCount,n)
  cam.fov=.86
  cam.updateProjectionMatrix()
  strands(tint,4.125,{camera:cam,screenHeight:1080})
  frozen(tint,4.125)
  assert.deepEqual(cueActual,first)
  const packedVersion=strands.atlas.version
  strands.breeze(9.75)
  assert.notDeepEqual(cueActual,first)
  strands.breeze(19.125)
  assert.deepEqual(cueActual,first)
  assert.equal(strands.atlas.version,packedVersion,'Isolated breeze changed the fixed anchors')
  // Leave the fixed-cloth view anywhere in the period, even across its
  // wrap. Match the old tip field exactly. Pressure returns to the moving
  // cloth first, then the fine oscillation returns within one full loop.
  const cycle=SOURCE_SECONDS,step=1/120
  const phaseDelta=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b))*cycle/(2*Math.PI)
  const ref=phase=>{strands.breeze(phase);return cueActual.clone()}
  const held=14.88
  const reference=Array.from({length:cycle/step+2},(_,i)=>ref((held+i*step)%cycle))
  for(const at of [.1,3.93,7.38,7.39,10.33,14.48,14.88,14.92]){
    const last=ref(at)
    strands.recouple(held,at)
    const joined=ref(held)
    assert(joined.distanceTo(last)<1e-10,'Hair moved as the cloth resumed')
    assert.deepEqual(ref(held),joined,'Paused air must not drift on repaint')
    let prior=joined
    for(let j=1;j<reference.length;j++){
      const next=ref((held+j*step)%cycle)
      const rate=phaseDelta(next.x,prior.x)/step
      assert(rate>.2499&&rate<1.7501,'Reversed or discontinuous tip phase')
      if(j*step>=.36){
        assert.equal(next.y,reference[j].y,'Air failed to follow the main gust')
        assert.equal(next.z,reference[j].z)
      }
      prior=next
    }
    assert.deepEqual(prior,reference.at(-1),'Free tips failed to rejoin the loop')
  }
  assert.equal(strands.atlas.version,packedVersion,'Wind handoff uploaded geometry')
  assert.deepEqual(strands.atlas.image.data,frozen.atlas.image.data)
  assert.equal(shape.instanceCount,strands.count)
  assert(strands.uploadBytes<before*.42)
  for(const attr of Object.values(streams))assert.equal(attr.version,0,'Per-strand upload')
  console.log(nx+'×'+ny,'production roots',strands.count,'atlas bytes',strands.uploadBytes,'nine-segment curves checked')
  rendered.material.dispose()
  mesh.children.at(-1).material.dispose()
  if(process.argv.includes('--bench'))bench(place,update)
  hairs.material.dispose()
  mesh.material.userData.backWindow.dispose()
}

check(144,72)
check(216,104)
