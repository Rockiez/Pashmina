// Fit a candidate for a new drape. The shipped orientations are an authored
// camera track. Re-fitting with a different wind field changes the lens path.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {Vector3,Matrix4,Quaternion} from 'three/webgpu'
import {SOURCE_SECONDS} from '../src/timing.js'
import {sampleGuide} from '../src/guide.js'

// Camera bookmarks in the moving frame of the woven edge. Each row is
// [wind cue in seconds, along-edge bearing, elevation off the edge, roll].
// The opening angles preserve the original still plates. The camera stays
// on the outside of the turn, including when a distant fold crosses behind it.
const plates={
  fly:[
    [0,-28,-36,-18],[1.4,22,-54,11],[3.15,58,-31,24],[4.72,64,-52,-6],
    [6.1,37,-22,-22],[7.419262,67.34,-60.325,-27.186],[8.75,53,-53,-2],
    [10.35,9,-21,21],[11.85,-43,-48,11],[13.52,-63,-33,-4]
  ],
  edge:[
    [0,12,37,-25],[1.9,48,16,-4],[3.75,-16,44,14],[5.35,-54,12,28],
    [6.65,15,-28,3],[7.78,7.1,-.419,-16.055],[9.64,20,35,-29],
    [11.3,-14,19,-6],[12.7,-35,-14,8],[13.92,-15,18,-7]
  ],
  local:[
    [0,38,-32,9],[1.53,12,-55,-14],[3.05,-42,-29,-7],[4.437866,20.962,-26.565,11.998],
    [6.21,12,-25,20],[8.2,-46,-23,-5],[10.16,41,-31,-29],
    [11.86,9,-62,-13],[13.78,39,-24,14]
  ]
}

// Interpolate a periodic set of cues with a shared tangent at each knot.
function arc(keys,time,out){
  const n=keys.length
  let i=0
  while(i<n-1 && keys[i+1][0]<=time)i++
  const p=keys[(i+n-1)%n],a=keys[i],b=keys[(i+1)%n],q=keys[(i+2)%n]
  const length=(b[0]-a[0]+SOURCE_SECONDS)%SOURCE_SECONDS
  const u=(time-a[0])/length
  const v=1-u, factor=Math.PI/180
  const lead=length/((b[0]-p[0]+SOURCE_SECONDS)%SOURCE_SECONDS)
  const tail=length/((q[0]-a[0]+SOURCE_SECONDS)%SOURCE_SECONDS)
  for(let k=1;k<4;k++){
    out[k-1]=(a[k]+(b[k]-a[k])*u*u*(3-2*u)
      +(b[k]-p[k])*lead*v*v*u-(q[k]-a[k])*tail*u*u*v)*factor
  }
}

const axis=new Vector3(0,0,1)

const wasm=readFileSync(new URL('../public/wind.wasm',import.meta.url))
const api=(await WebAssembly.instantiate(wasm,{env:{abort(){throw Error('Drape fit failed')}}})).instance.exports
const nx=216,ny=104,stride=nx+1
const addr=api.__new(12*stride*(ny+1),1)
const pos=new Float32Array(api.memory.buffer,addr,3*stride*(ny+1))
const p=(i,j=0)=>new Vector3().fromArray(pos,3*(j*stride+i))
const guide={},knots=180,steps=4,count=knots*steps
const angles=[],basis=new Matrix4(),bank=new Quaternion()
function frame(i,path,time){
  api.shape(addr,nx,ny,time,0,0)
  const tangent=p(i+2).sub(p(i-2)).normalize()
  const normal=new Vector3().crossVectors(tangent,p(i,3).sub(p(i))).normalize()
  const across=new Vector3().crossVectors(normal,tangent)
  arc(plates[path],time,angles)
  const [yaw,tilt,roll]=angles
  const eye=tangent.clone().multiplyScalar(Math.sin(yaw))
    .addScaledVector(across,-Math.cos(yaw)*Math.cos(tilt))
    .addScaledVector(normal,Math.cos(yaw)*Math.sin(tilt)).normalize()
  const y=new Vector3().crossVectors(eye,tangent).normalize()
  const x=new Vector3().crossVectors(y,eye)
  basis.makeBasis(x,y,eye)
  return new Quaternion().setFromRotationMatrix(basis).invert()
    .premultiply(bank.setFromAxisAngle(axis,roll))
}
for(const [path,id,opening,sigma] of [
  ['fly',151,7.419262409,.167],['edge',67,7.78000069,.115],['local',93,4.43786621,.13]
]){
  const time=i=>i*SOURCE_SECONDS/count
  const aim=Array.from({length:count},(_,i)=>frame(id,path,time(i)))
  const spread=sigma*count/SOURCE_SECONDS,reach=Math.ceil(3.5*spread)
  const q=[]
  for(let j=0;j<count;j+=steps){
    const c=aim[j],v=[0,0,0,0]
    for(let k=-reach;k<=reach;k++){
      const p=aim[(j+k+count)%count]
      const w=Math.exp(-.5*(k/spread)**2)*Math.sign(c.dot(p))
      p.toArray().forEach((x,i)=>v[i]+=w*x)
    }
    q.push(new Quaternion().fromArray(v).normalize())
  }
  // Preserve the published photograph. Spread the small angular correction
  // over its neighbours, not a one-frame snap at the start of playback.
  const exact=frame(id,path,opening)
  const correction=new Quaternion(),near=new Quaternion()
  for(let k=0;k<3;k++){
    const data=q.flatMap(x=>x.toArray())
    sampleGuide(data,opening,near)
    correction.copy(exact).multiply(near.invert())
    q.forEach((p,j)=>{
      const dt=Math.abs(time(j*steps)-opening),d=Math.min(dt,SOURCE_SECONDS-dt)
      p.premultiply(new Quaternion().slerp(correction,Math.exp(-.5*(d/.36)**2)))
    })
  }
  guide[path]=q.flatMap(v=>v.toArray().map(x=>Math.round(x*32767)))
}
const file='// Generated camera orientations. See scripts/hem-course.mjs.\nexport const courses='+JSON.stringify(guide)+'\n'
const output = new URL('../dist/hem-angles.candidate.js',import.meta.url)
mkdirSync(new URL('.',output),{recursive:true})
writeFileSync(output,file)
console.log('Candidate written to dist/hem-angles.candidate.js. Preview before replacing the camera track.')
