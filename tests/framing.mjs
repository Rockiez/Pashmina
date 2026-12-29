import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as T from 'three/webgpu'
import { Lens, OPENINGS, settle, DETAILS } from '../src/lens.js'
import { fringe } from '../src/fringe.js'
import { sun, aperture, lightFrame, shaftFrame } from '../materials/cashmere/aperture.js'
import { lightFootprint } from '../materials/cashmere/daylight.js'
import { advancePose, motionRate, presentationTime, poseAtTime, LOOP_SECONDS, SOURCE_SECONDS, ShotBlend } from '../src/timing.js'

const {instance:{exports:wasm}}=await WebAssembly.instantiate(
  await readFile(new URL('../public/wind.wasm',import.meta.url)),{env:{abort(){throw Error('WASM abort')}}})
const camera=new T.PerspectiveCamera(35,1,.1,32)
camera.updateMatrixWorld()
const cameraSpace=new T.Matrix4(), clip=new T.Matrix4(), vertex=new T.Vector3()
const tint=new T.Color(0xffffff)

// The moving image is sampled continuously, including at 120 Hz. Seeking
// a study frame preserves the authored 0–899 pose indices under the variable wind.
assert.equal(LOOP_SECONDS,30)
assert.equal(SOURCE_SECONDS,15)
const phaseDistance=(a,b)=>Math.min(Math.abs(a-b),Math.abs(Math.abs(a-b)-SOURCE_SECONDS))
for(const hz of [24,30,60,90,120,144]){
  for(const start of [0,...OPENINGS]){
    let time=start
    for(let k=1;k<=LOOP_SECONDS*hz;k++){
      const next=advancePose(time,1/hz)
      const rate=phaseDistance(time,next)*hz*2
      assert(rate>.53 && rate<1.49,'The shawl stopped or rushed')
      assert(Math.abs(rate-motionRate(time))<.05,'Discontinuous wind speed')
      const expected=poseAtTime(presentationTime(start)+k/hz)
      assert(phaseDistance(next,expected)<1e-9,'Clock drift')
      time=next
    }
    assert(phaseDistance(time,start)<1e-9,'The air or camera jumped at the loop')
    assert.equal(advancePose(time,0),time)
  }
  const shots=new ShotBlend(0)
  for(const index of [1,2,0]){
    shots.to(index)
    assert(shots.moving)
    let steps=0
    while(shots.moving){
      const f=shots.flight,d=shots.detail
      shots.advance(1/hz)
      const speed=hz*Math.max(Math.abs(shots.flight-f),Math.abs(shots.detail-d))
      assert(speed<=.626,'Transition rushed the fabric')
      if(!steps || !shots.moving)assert(speed<.024,'Abrupt start or stop')
      assert(shots.flight>=0 && shots.detail>=0 && shots.flight+shots.detail<=1+1e-9)
      assert(++steps<3*hz)
    }
    assert.equal(shots.flight,Number(index===1))
    assert.equal(shots.detail,Number(index===2))
  }
  for(const index of [1,2,1,0,2,0]){
    const pose=[shots.flight,shots.detail]
    shots.to(index)
    shots.advance(0)
    assert.deepEqual([shots.flight,shots.detail],pose,'Stepped when interrupting a change of shot')
    for(let i=0;i<hz/3;i++)shots.advance(1/hz)
  }
}
for(let i=0;i<900;i++)assert(phaseDistance(advancePose(0,presentationTime(i/60)),i/60)<1e-10)
assert.equal(presentationTime(15),30)
assert(phaseDistance(poseAtTime(-1),poseAtTime(29))<1e-12)
for(const [from,to,min,max] of [[5.2,6.38,1.55,1.85],[7.57,7.95,1.2,1.5],[8.88,10.83,4.5,5]]){
  const span=presentationTime(to)-presentationTime(from)
  assert(span>min && span<max,'Lift, suspension and release must stay distinct')
}
// Probe the actual phase returned by the WASM, including the most
// demanding near-to-far crossfades during both the hover and release.
function testFlight(){
  const nx=144,ny=72,n=(nx+1)*(ny+1)
  const address=wasm.__new(n*12,1)
  const pos=new Float32Array(wasm.memory.buffer,address,n*3)
  function at(time,shot){
    return wasm.shape(address,nx,ny,time,shot.flight,shot.detail)
  }
  for(const start of [5.2,7.18,9.5,14.45])for(const from of [0,1,2])for(const to of [0,1,2]){
    if(from===to)continue
    const shot=new ShotBlend(from)
    let time=start,prev=at(start,shot),frames=0
    shot.to(to)
    while(shot.moving){
      time=advancePose(time,1/24)
      shot.advance(1/24,motionRate(time))
      const cue=at(time,shot)
      const delta=(cue-prev+SOURCE_SECONDS)%SOURCE_SECONDS
      assert(delta>.0001 && delta<.057,'Shot change stopped, reversed or jumped')
      prev=cue
      assert(++frames<4*24)
    }
  }
  function sample(t){
    wasm.shape(address,nx,ny,t,0,0)
    let y=0,top=-Infinity,bottom=Infinity
    for(let i=1;i<pos.length;i+=3){
      y+=pos[i]
      top=Math.max(top,pos[i])
      bottom=Math.min(bottom,pos[i])
    }
    let span=0
    for(let j=0;j<=ny;j++){
      const i=j*3*(nx+1),end=i+3*nx
      span+=Math.hypot(pos[end]-pos[i],pos[end+1]-pos[i+1],pos[end+2]-pos[i+2])
    }
    return {y:y/n,height:top-bottom,span:span/(ny+1)}
  }
  const velocity=(a,b)=>(sample(b).y-sample(a).y)/(presentationTime(b)-presentationTime(a))
  const lift=velocity(5.2,6.38),hold=velocity(7.57,7.95)
  // The ends swing from depth into a tall, open arc. Their 3D distance
  // first contracts, then lengthens again as the train unfolds.
  const opening=sample(10.83).height-sample(8.88).height
  const unroll=sample(10.83).span-sample(10).span
  const trailing=sample(7.95).span-sample(7.57).span
  console.log('Lift and hover, vertical units/s',lift.toFixed(3),hold.toFixed(3),'height gain',opening.toFixed(3),'unroll',unroll.toFixed(3))
  assert(lift>.55 && Math.abs(hold)<.12 && trailing>.1 && opening>3 && unroll>.92,'The rise, hover or release lost definition')
}
testFlight()
console.log('30 s fabric clock, 900 indexed poses and 24–144 Hz shot changes passed')

// Project the same broad source over every lens, crop and transition.
// A circular footprint must stay circular in pixel space on tall screens.
const footprint=new T.Vector4()
for(const aspect of [390/844,1,16/9,21/9])for(const zoom of [.4,.7,1,1.75,2.65]){
  const near=T.MathUtils.smoothstep(zoom,.4,1)
  for(const [flight,detail] of [[0,0],[1,0],[0,1],[.5,.5],[.5,0],[0,.5]]){
    const lens={camera:new T.PerspectiveCamera(20/zoom,aspect,.1,32),
      cloth:new T.Object3D(),portrait:T.MathUtils.smoothstep(1/aspect,.88,1.91),near}
    let initial,previous
    for(let k=0;k<=900;k++){
      const phase=k*Math.PI*2/900
      lens.camera.position.z=16.65-7.8*flight-.1*detail+1.22*Math.cos(phase+4)
      lens.cloth.position.z=.5*Math.sin(phase)
      lightFootprint(lens,footprint)
      assert(Math.abs(footprint.x*aspect-footprint.y)<1e-10,'Anisotropic light in pixel space')
      assert(footprint.y>=.065 && footprint.y<=.175)
      if(!initial)initial=footprint.clone()
      if(previous)assert(Math.abs(previous-footprint.y)<.001,'Shadow diameter jumped')
      if(k===900)assert(initial.sub(footprint).length()<1e-10,'Shadow discontinuity at loop')
      previous=footprint.y
    }
  }
}
console.log('Soft light projection through portrait, wide, zoom and shot changes passed')

// Once idle, the next pressed stroke may be the first frame requested
// for several seconds. Resuming rendering must not advance the lens.
for(const hz of [30,60,120]) {
  let mix=0
  for(const aim of [1,0]){
    for(let i=0;i<7*hz;i++)mix=settle(mix,aim,1.65,1/hz)
    assert.equal(mix,aim,'The paused view retained a fractional transition')
    assert.equal(settle(mix,aim,1.65,1/hz),mix)
  }
}

// Probe actual yarn positions in the light's orthographic view. This
// checks entry into the fixed opening, before shadowing or tone mapping.
function checkCrossing(lens,ptr,pos){
  // The slit lies in a plane perpendicular to the sun. Measure its
  // horizontal axis in the camera plane, independently of the shader.
  const u=new T.Vector3().crossVectors(sun,new T.Vector3(0,0,1)).normalize()
  const v=new T.Vector3().crossVectors(u,sun)
  const point=new T.Vector3()
  const {cloth,nx,ny}=lens
  const hold=presentationTime(7.78)-presentationTime(OPENINGS[0])
  assert(hold>5 && hold<7,'The opening no longer leads into the first hover')
  const coverage=time=>{
    const cue=wasm.shape(ptr,nx,ny,time,0,0)
    lens.compose(10,cue,0,0)
    const frame=lightFrame(lens)
    let lit=0,hem=0
    for(let i=0;i<pos.length/3;i++){
      point.fromArray(pos,i*3).applyQuaternion(cloth.quaternion)
      const x=point.dot(u)-frame.x
      const y=(point.dot(v)-frame.y-x*frame.z)*frame.w
      const strength=aperture(x,y)
      if(strength>.25){
        lit++
        if(i<=nx||i>=ny*(nx+1)||i%(nx+1)===0||i%(nx+1)===nx)hem++
      }
    }
    return [lit/(pos.length/3),hem/(2*(nx+ny))]
  }
  for(const [w,h] of [[16,9],[1,1],[390,844]]){
    lens.resize(w,h)
    for(const zoom of [1,.85,.7,.55,.4]){
      lens.to(zoom)
      const [start]=coverage(OPENINGS[0])
      const [peak,rim]=coverage(7.78)
      const [late]=coverage(13)
      assert(start<.025 && late<peak*.5,'The opening or trailing fabric is already in the beam')
      assert(peak>.06 && peak<.5 && rim>.07,'The beam missed the lifted cloth or washed out the fold')
      if(zoom===1){
        const [rise]=coverage(6.38)
        assert(rise>start+.02 && rise<peak*.75,'The beam must spread gradually as the fabric rises')
      }
    }
  }
  // Trace the centre of the narrow slit back through the actual moving
  // triangles. This catches a shaft that only lights the empty studio,
  // or one that stays attached to a single patch throughout the lift.
  lens.to(1)
  const [a,b,c,d]=Array.from({length:4},()=>new T.Vector3())
  function layers(time){
    const cue=wasm.shape(ptr,nx,ny,time,0,0)
    lens.compose(10,cue,0,0)
    const frame=lightFrame(lens),slot=shaftFrame(lens)
    const origin=u.clone().multiplyScalar(frame.x+slot.x)
      .addScaledVector(v,frame.y+slot.y/frame.w+slot.x*frame.z)
      .addScaledVector(sun,8)
    const inverse=cloth.quaternion.clone().invert()
    const ray=new T.Ray(origin.applyQuaternion(inverse),sun.clone().negate().applyQuaternion(inverse))
    let n=0
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const k=j*(nx+1)+i
      a.fromArray(pos,k*3)
      b.fromArray(pos,(k+1)*3)
      c.fromArray(pos,(k+nx+1)*3)
      d.fromArray(pos,(k+nx+2)*3)
      if(ray.intersectTriangle(a,b,c,false,point))n++
      if(ray.intersectTriangle(b,d,c,false,point))n++
    }
    return n
  }
  for(const [w,h] of [[16,9],[1,1],[4,5],[390,844]]){
    lens.resize(w,h)
    const path=[OPENINGS[0],6.25,6.75,7.87,478/60,8.17,9,9.67,10.42].map(layers)
    console.log(nx+'×'+ny,w+'/'+h,'rear beam layers',path.join(' / '))
    assert.equal(path[0],0,'The shaft should first appear in empty air')
    const folded=path.findIndex((n,i)=>i>=3 && n>=2)
    const thin=path.findIndex((n,i)=>i>folded && n===1)
    assert(folded>=3 && thin>folded && path.slice(thin+1).includes(0),
      'The lifted folds must pass from overlapping layers to one layer and clear the shaft')
  }
}

function check(nx,ny,sizes){
  const geom=new T.BufferGeometry()
  const count=(nx+1)*(ny+1)*3
  const ptr=wasm.__new(count*4,1)
  const pos=new Float32Array(wasm.memory.buffer,ptr,count)
  geom.setAttribute('position',new T.BufferAttribute(pos,3))
  const shawl=new T.Mesh(geom)
  const tassels=fringe(shawl,nx,ny)
  const tips=shawl.children[0].geometry.attributes.position.array
  const lens=new Lens(camera,shawl,nx,ny)
  // Reproject each tagged point under every aspect ratio. The transverse
  // field is specified in millimetres at the edge, not at the origin.
  const focusPoint=new T.Vector3()
  for(const {time,mode,zoom,inspect} of DETAILS){
    const d=+(mode===2),cue=wasm.shape(ptr,nx,ny,time,0,d)
    for(const [width,height] of sizes){
      lens.resize(width,height)
      lens.to(1)
      lens.compose(10,cue,0,d)
      const before=[...shawl.position.toArray(),lens.focus,camera.fov]
      lens.inspect=inspect
      lens.to(zoom)
      lens.compose(10,cue,0,d)
      const curve=new T.CatmullRomCurve3(Array.from({length:nx+1},(_,i)=>
        new T.Vector3().fromArray(pos,3*i)),false,'catmullrom')
      curve.getPoint(inspect.u,focusPoint)
        .applyQuaternion(shawl.quaternion).add(shawl.position)
      const focus=camera.position.z-focusPoint.z
      assert(Math.abs(lens.focus-focus)<1e-7)
      assert(Math.abs(500*focus/camera.projectionMatrix.elements[0]-inspect.mm)<1e-6)
      focusPoint.project(camera)
      assert(Math.hypot(focusPoint.x,focusPoint.y)<1e-6,'Hem drift in close-up')
      for(const [factor,mm] of [[inspect.mm/26,26],[20,15],[.001,180],[2,90]]){
        lens.magnify(factor)
        for(let k=0;k<160&&lens.moving;k++)lens.compose(1/60,cue,0,d)
        assert(!lens.moving&&lens.inspect===inspect)
        assert(Math.abs(lens.focus-focus)<1e-7)
        assert(Math.abs(500*focus/camera.projectionMatrix.elements[0]-mm)<1e-6)
      }
      lens.releaseStudy()
      lens.compose(1/60,cue,0,d)
      const fov=camera.fov
      lens.track(inspect)
      lens.compose(0,cue,0,d)
      assert(Math.abs(camera.fov-fov)<1e-8,'Clicking during exit snapped the camera')
      lens.releaseStudy()
      for(let k=0;k<320&&lens.moving;k++){
        lens.compose(1/60,cue,0,d)
        assert(Number.isFinite(lens.focus)&&camera.fov>0)
      }
      assert(!lens.inspect&&!lens.moving)
      assert.deepEqual([...shawl.position.toArray(),lens.focus,camera.fov],before)
    }
  }
  checkCrossing(lens,ptr,pos)
  lens.to(.4)
  assert.equal(lens.view,'wide')
  let max=0
  for(const [flight,detail] of [[0,0],[1,0],[0,1]]){
    for(let frame=0;frame<180;frame++){
      const cue=wasm.shape(ptr,nx,ny,frame/12,flight,detail)
      for(const [width,height] of sizes){
        lens.resize(width,height)
        // Let the lens settle fully. Cropping during a zoom is intentional.
        lens.compose(10,cue,flight,detail)
        tassels(cue,tint)
        assert(Number.isFinite(lens.focus))
        shawl.updateMatrix()
        cameraSpace.multiplyMatrices(camera.matrixWorldInverse,shawl.matrix)
        clip.multiplyMatrices(camera.projectionMatrix,cameraSpace)
        for(const source of [pos,tips])for(let k=0;k<source.length;k+=3){
          vertex.fromArray(source,k).applyMatrix4(clip)
          max=Math.max(max,Math.abs(vertex.x),Math.abs(vertex.y))
        }
      }
    }
  }
  assert(max<.96,'A hem or tassel approached the edge of the full view, clip coordinate '+max)
  // Frame the moving near views with the real camera transform. At each
  // pose check depth, the presence of cloth in frame, a fixed field of
  // view on each prime lens, and projection of a one-pixel finger stroke.
  const fovs=[]
  for(const [width,height] of [sizes[0],sizes[2]]){
    lens.resize(width,height)
    lens.to(1)
    const angles=[]
    for(const [i,start] of OPENINGS.entries()){
      const flight=+(i===1),detail=+(i===2)
      const measures=[]
      const capture=time=>{
        const cue=wasm.shape(ptr,nx,ny,time,flight,detail)
        lens.compose(10,cue,flight,detail)
        shawl.updateMatrix()
        cameraSpace.multiplyMatrices(camera.matrixWorldInverse,shawl.matrix)
        clip.multiplyMatrices(camera.projectionMatrix,cameraSpace)
        let inFrame=0
        for(let k=0;k<pos.length;k+=9){
          vertex.fromArray(pos,k).applyMatrix4(clip)
          assert(vertex.z>-1&&vertex.z<1,'Near/far clipping in shot '+(i+1))
          if(Math.max(Math.abs(vertex.x),Math.abs(vertex.y))<1)inFrame++
        }
        assert(inFrame>0,'Empty near view')
        const z=camera.position.z-lens.focus
        const expected=lens.unitsPerPixel(z)
        const dy=new T.Vector3(0,expected,z).project(camera).y
        assert(Math.abs(dy*height*.5-1)<1e-5,'Dolly travel changed the scale of a stroke')
        measures.push([camera.fov,camera.position.z,lens.focus,...lightFootprint(lens,footprint).toArray(),...shawl.quaternion.toArray(),...shawl.position.toArray()])
      }
      capture(0)
      for(let k=0;k<60;k++)capture((start+k/4)%15)
      capture(15)
      assert.deepEqual(measures[0],measures.at(-1),'A camera seam appeared at the end of the loop')
      assert(measures.every(m=>m.every(Number.isFinite)&&Math.abs(m[0]-camera.fov)<1e-5))
      const track=measures.map(m=>m[1])
      assert(Math.max(...track)-Math.min(...track)>.1,'No dolly motion')
      angles.push(camera.fov)
    }
    assert(angles[2]<angles[0]&&angles[0]<angles[1],'The three lenses lost their optical order')
    fovs.push(angles.map(v=>v.toFixed(1)).join('/'))
  }
  console.log(nx+'×'+ny+' near-view vertical fields of view',fovs.join(', '))
  lens.to(2.35)
  for(let n=0;n<180 && lens.moving;n++)lens.compose(1/60,0,0,1)
  assert.equal(lens.zoom,lens.aim)
  const frozen=[...shawl.position.toArray(),lens.focus,camera.fov]
  lens.compose(1/60,0,0,1)
  assert.deepEqual([...shawl.position.toArray(),lens.focus,camera.fov],frozen)
  console.log(nx+'×'+ny+' full view incl. fringe, minimum margin '+(50*(1-max)).toFixed(1)+'%')
}

check(144,72,[[390,844],[320,568],[555,1261],[4,3]])
check(216,104,[[3,4],[1,1],[16,9],[21,9]])
