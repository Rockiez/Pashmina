import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import * as T from 'three/webgpu'
import {focusKernel, shadowKernel} from '../materials/cashmere/post-kernel.js'
import {Lens, DETAILS} from '../src/lens.js'
import {sun} from '../materials/cashmere/aperture.js'
import {poseAtTime} from '../src/timing.js'

// Recover the five impulse responses of the original bilinear kernel by
// distributing each tap over adjacent texels. Equality for these five basis
// vectors implies equality for any RGB signal, including clamped edges.
function checkFocus(mobile){
  const {n,reach,weights,norm,moment}=focusKernel(mobile)
  assert.equal(n,mobile?6:7)
  assert.equal(reach,2.65)
  let worst=0,quantized=0
  for(let j=0;j<=4096;j++){
    const extent=j/2048,raw=[0,0,0,0,0],fixed=[0,0,0,0,0]
    const q=x=>Math.round(x*256)/256
    for(let i=-n;i<=n;i++){
      const x=2+i*extent/n,k=Math.floor(x),f=x-k
      const w=Math.exp(-.5*(2.65*i/n)**2)/norm
      raw[k]+=w*(1-f)
      fixed[k]+=w*(1-q(f))
      if(k<4){raw[k+1]+=w*f;fixed[k+1]+=w*q(f)}
    }
    let outer=0
    for(let i=Math.floor(n/2)+1;i<=n;i++)outer+=Math.max(0,extent*i/n-1)*weights[i-1]
    const side=extent*moment-outer,offset=outer/Math.max(1e-8,side),w=side/norm
    const stencil=f=>[w*f,w*(1-f),1-2*w,w*(1-f),w*f]
    const fused=stencil(offset),rounded=stencil(q(offset))
    assert(fused.every(v=>v>=0))
    for(let i=0;i<5;i++){
      worst=Math.max(worst,Math.abs(fused[i]-raw[i]))
      quantized=Math.max(quantized,Math.abs(rounded[i]-fixed[i]))
    }
  }
  assert(worst<1e-14,'Defocus weights differ from the full convolution')
  console.log('  4097 radii, worst coefficient error',worst.toExponential(2),
    'with simulated 8-bit interpolation',quantized.toFixed(6))
}

// Each bilinear mip sample sees two blocks per axis. Endpoints at texel
// centres see exactly one. Scan fractional centres, including clamp-to-edge.
function checkSupport(mobile){
  const {size,span,disk,minRadius,growth,frontLod,foldLod,airMip,foldMip}=shadowKernel(mobile)
  assert.equal(size,mobile?640:896)
  assert.equal(disk.length,mobile?21:24)
  const largest=2**Math.ceil(Math.max(frontLod,foldLod))
  const radius=(minRadius+growth)*size/span
  const air=largest+(largest-1)/2
  const fold=air+radius*Math.max(...disk.flat().map(Math.abs))
  assert(air<2**(airMip-1) && fold<2**(foldMip-1),'Support extends outside the empty region test')
  function range(x,block){
    const coord=x/block-.5
    const clamp=i=>Math.min(size/block-1,Math.max(0,i))
    return [clamp(Math.floor(coord))*block,(clamp(Math.ceil(coord))+1)*block-1]
  }
  for(const [mip,offsets] of [[airMip,[0]],[foldMip,disk.flat().map(v=>v*radius)]]){
    const block=2**mip
    assert.equal(size%block,0,'A partial mip block may omit coverage')
    for(const edge of [0,size])for(let k=-block*64;k<=block*64;k++){
      const x=edge+k/32,[left,right]=range(x,block)
      for(const offset of offsets){
        const [a,b]=range(x+offset,largest)
        assert(a>=left && b<=right,'Classified empty despite possible contact')
      }
    }
  }
  console.log('  maximum per-axis shadow reach',fold.toFixed(4),'of',2**(foldMip-1),
    'texels, air',air,'of',2**(airMip-1))
}

// An estimate from actual material-space vertices, not GPU measurements.
// Counts include hidden vertices, without raster area weighting or filtered
// CoC. Requires a previously compiled public/wind.wasm.
async function sampleMotion(frames){
  const {instance:{exports:api}}=await WebAssembly.instantiate(
    await readFile(new URL('../public/wind.wasm',import.meta.url)),{env:{abort(){throw Error('WASM abort')}}})
  const point=new T.Vector3(),onLight=new T.Vector3()
  for(const [nx,ny,w,h,dpr] of [[216,104,1920,1080,1],[144,72,390,844,2]]){
    const N=(nx+1)*(ny+1),ptr=api.__new(N*12,1)
    const p=new Float32Array(api.memory.buffer,ptr,3*N)
    const geometry=new T.PlaneGeometry(1,1,nx,ny),camera=new T.PerspectiveCamera(35,w/h,.1,32)
    const cloth=new T.Mesh(geometry),lens=new Lens(camera,cloth,nx,ny)
    geometry.setAttribute('position',new T.BufferAttribute(p,3))
    lens.resize(w,h)
    const shots=[['wide',.4,0,0],['hero',1,0,0],['flight',1,1,0],['detail',1,0,1],
      ['edge',2.65,0,0,DETAILS.find(s=>s.name==='edge').inspect]]
    for(const [name,zoom,roll,calm,inspect] of shots){
      lens.inspect=inspect
      lens.zoom=lens.aim=zoom
      let minimum=Infinity,maximum=-Infinity,near=0,total=0
      for(let frame=0;frame<frames;frame++){
        const t=poseAtTime(30*frame/frames)
        const cue=api.shape(ptr,nx,ny,t,roll,calm)
        lens.compose(1,cue,roll,calm)
        onLight.copy(sun).applyQuaternion(cloth.quaternion.clone().invert())
        const k=1/(2*Math.tan(camera.fov*Math.PI/360))
        for(let j=0;j<N;j++){
          point.fromArray(p,3*j)
          const depth=point.dot(onLight)+5
          minimum=Math.min(depth,minimum)
          maximum=Math.max(depth,maximum)
          point.applyQuaternion(cloth.quaternion).add(cloth.position)
          const z=camera.position.z-point.z
          const x=.5+point.x*k/(camera.aspect*z),y=.5-point.y*k/z
          if(x<0||x>1||y<0||y>1)continue
          total++
          const coc=T.MathUtils.smoothstep(Math.abs(lens.focus-z)*lens.focus/z,.25,2.23)
          const falloff=T.MathUtils.smoothstep(Math.hypot(x-.57,y-.49),.37,.82)
          const extent=(4.45*coc+.69*falloff)*lens.aperture*.53*2.65*dpr
          if(extent<=2)near++
        }
      }
      assert(total>0 && minimum>0,'Empty view or nonpositive shadow depth')
      console.log(nx,name,'light depth',minimum.toFixed(3),maximum.toFixed(3),
        'in-frame vertices',total,'within 2 px',(100*near/total).toFixed(1)+'%')
    }
    geometry.dispose()
    cloth.material.dispose()
  }
}

for(const mobile of [false,true]){
  console.log(mobile?'Mobile':'Desktop')
  checkFocus(mobile)
  checkSupport(mobile)
}
const motion=process.argv.slice(2).find(arg=>arg==='--motion'||arg.startsWith('--motion='))
if(motion){
  const frames=Number(motion.split('=')[1]??30)
  assert(Number.isInteger(frames)&&frames>0)
  await sampleMotion(frames)
}

// Optional Three r188 code-generation check. No canvas context, adapter,
// command submission or hardware timing. The distinct paths matter here:
// building the front layer inside both branches emits duplicate reads.
async function checkShaders(){
  const {float,vec3}=await import('three/tsl')
  const {backWindow}=await import('../materials/cashmere/shadow.js')
  const {studioAir}=await import('../materials/cashmere/atmosphere.js')
  const {roomReturn}=await import('../materials/cashmere/optics/bounce.js')
  const {createCameraPass}=await import('../materials/cashmere/focus.js')
  for(const forceWebGL of [false,true])for(const mobile of [false,true])for(const active of [false,true]){
    const post={focus:active,shadow:active,air:active}
    const renderer=new T.WebGPURenderer({forceWebGL,canvas:{width:800,height:600,style:{}},alpha:true,antialias:true})
    // Supply only the binding and feature queries used by the source writer.
    renderer.backend.renderer=renderer
    renderer._bindings={getSharedBindGroup:group=>group}
    renderer.hasFeature=renderer.hasCompatibility=()=>false
    const scene=new T.Scene(),camera=new T.PerspectiveCamera(20,4/3,.1,32)
    camera.position.z=16
    const tint=vec3(.5,.25,.08),light=backWindow(sun,tint,float(1),mobile,post)
    const mat=new T.MeshBasicNodeMaterial(),mesh=new T.Mesh(new T.PlaneGeometry(1,1),mat)
    mat.colorNode=light.beam(float(.85)).mul(light.visibility(float(.8)))
    scene.add(mesh)
    function lower(object){
      const b=renderer.backend.createNodeBuilder(object,renderer)
      b.scene=scene
      b.camera=camera
      b.context.material=b.material=object.material
      b.build()
      return b
    }
    const reads=source=>(source.match(/texture(?:SampleLevel|Lod)\(/g)||[]).length
    const nested=(source,depth)=>reads(source.split('\n').filter(s=>s.startsWith('\t'.repeat(depth))).join('\n'))
    const disk=mobile?21:24
    const shadow=lower(mesh).fragmentShader
    assert.equal(reads(shadow),5+2*disk+Number(active),'Unexpected material shadow reads')
    assert.equal(nested(shadow,2),active?disk:0,'Rear reads escaped the conditional')
    let quad
    renderer.render=object=>{quad=object}
    const targets=new T.RenderTarget(2,2,{depthTexture:new T.DepthTexture(2,2)})
    const air=studioAir(camera,light,targets.depthTexture,mobile,post)
    const lens={flight:0,portrait:0,detail:0,near:1,focus:16,magnification:8.9,screenHeight:600,cloth:mesh,camera}
    air.render(renderer,mesh,lens)
    const volume=lower(quad).fragmentShader
    assert.equal(reads(volume),active?5:4,'Unexpected air reads')
    assert.equal(nested(volume,3),active?2:0,'Air blocker reads escaped the conditional')
    assert(volume.includes(mobile?'i < 22':'i < 34'),'Changed ray-march count')
    if(active){
      // The live profile gathers a separate, lower resolution return.
      // No additional reads belong inside the full camera ray march.
      const rear=backWindow(sun,tint,float(1),mobile,post,null,true)
      const previous=renderer.getRenderTarget()
      for(const layers of [0,1,2]){
        const room=roomReturn(rear,mobile,layers)
        const draws=[]
        renderer.render=object=>draws.push([renderer.getRenderTarget(),object])
        room.render(renderer)
        assert.equal(renderer.getRenderTarget(),previous)
        assert.equal(draws.length,2)
        assert.equal(draws[0][0],room.targets.flux)
        assert.equal(draws[1][0],room.targets.spread)
        assert.equal(room.targets.flux.width,mobile?160:224)
        assert.equal(room.targets.spread.width,mobile?96:144)
        const flux=lower(draws[0][1]).fragmentShader
        const spread=lower(draws[1][1]).fragmentShader
        assert.equal(reads(flux),2+4*layers,'Window and transmission taps changed')
        assert.equal(reads(spread),2*(mobile?13:24),'Unexpected diffuse return taps')
        const veil=studioAir(camera,rear,targets.depthTexture,mobile,post,layers)
        veil.render(renderer,mesh,lens)
        const airSource=lower(draws[2][1]).fragmentShader
        assert.equal(reads(airSource),layers===0?2:3+layers,'Unexpected air sampling count')
        assert(airSource.includes(mobile?'i < 22':'i < 34'))
        assert.equal(renderer.getRenderTarget(),previous)
        veil.dispose()
        room.dispose()
      }
      rear.dispose()
      renderer.render=object=>{quad=object}
    }
    const stages=[]
    mat.userData={tint,post,underlayer:{mask:targets.texture,focus:{},magnification:{},render(){}}}
    const render=createCameraPass(renderer,scene,camera,mobile,mesh,k=>stages.push(k))
    render(lens)
    assert.equal(mat.userData.underlayer.magnification.value,8.9)
    assert.deepEqual(stages,['shadow','underlayer','air','camera'])
    const across=lower(quad).updateBeforeNodes.find(n=>n.isRTTNode&&n.name==='Focus horizontal')
    const horizontal=lower(across._quadMesh).fragmentShader
    assert.equal(reads(horizontal),3+(mobile?13:15)+(active?3:0),'Unexpected focus reads')
    if(active){
      const branch=horizontal.slice(horizontal.indexOf('<= 2.0')).split('\n\t} else {')
      assert.equal(reads(branch[0]),3,'Expected three near-focus reads')
      assert.equal(reads(branch[1]),mobile?13:15,'Full defocus taps changed')
    }
    render.dispose()
    air.dispose()
    light.dispose()
    targets.dispose()
    mat.dispose()
    mesh.geometry.dispose()
  }
  console.log('WGSL and GLSL source budgets passed for both profiles and both A/B paths (no GPU)')
}
if(process.argv.includes('--shaders'))await checkShaders()
