import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Quaternion, Vector3 } from 'three/webgpu'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'
import { illuminate } from '../materials/cashmere/weave.js'

const {instance:{exports:api}}=await WebAssembly.instantiate(
  await readFile(new URL('../public/wind.wasm',import.meta.url)),
  {env:{abort(){throw Error('Studio abort')}}})
for(const [nx,ny] of [[144,72],[216,104]]){
  const count=(nx+1)*(ny+1)
  const ptr=api.__new(12*count,1),np=api.__new(12*count,1)
  const ao=api.__new(8*count,1),sp=api.__new(16*count,1)
  const p=new Float32Array(api.memory.buffer,ptr,3*count)
  const n=new Float32Array(api.memory.buffer,np,3*count)
  const s=new Float32Array(api.memory.buffer,sp,4*count)
  function sheet(folded,shade=false){
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
      const k=3*(j*(nx+1)+i),x=i/nx-.5,back=folded && x>0
      p[k]=(back?-x:x)*LENGTH
      p[k+1]=(j/ny-.5)*WIDTH
      p[k+2]=back?.35:0
      n[k]=0;n[k+1]=0;n[k+2]=(back||shade&&x>0)?-1:1
    }
    api.horizons(ptr,np,ao,nx,ny,sp)
    assert(s.every(v=>v>=0 && v<1.001 && Number.isFinite(v)))
  }
  const at=x=>{
    const k=4*((nx+1)*ny/2+x)
    return Array.from(s.subarray(k,k+4))
  }
  api.windowAxes(0,0,1,0,0,-1)
  sheet(false)
  const flat=at(nx/4)
  assert.deepEqual(flat.slice(0,2),[1,1])
  assert(Math.abs(flat[2]-1)<1e-5 && Math.abs(flat[3]-.77)<1e-5)
  sheet(true)
  const lower=at(nx/4),upper=at(3*nx/4)
  assert(lower[0]<.6 && lower[1]>.99 && upper[0]>.99 && upper[1]<.6,
    'A second layer must attenuate the light coming through it alone')
  assert(lower[2]<.65 && Math.abs(lower[3]-.77)<.01)
  // A sharp normal change on a flat test surface isolates the in-plane
  // redistribution of light from any direct occlusion by another patch.
  sheet(false,true)
  const mid=at(nx/2)
  assert(mid[2]<.999 && mid[2]>.8 && mid[3]>.77)
  assert.deepEqual(at(nx/4),flat)
  illuminate(api,new Quaternion())
  sheet(false)
  const sunlight=at(nx/4)
  illuminate(api,new Quaternion().setFromAxisAngle(new Vector3(0,1,0),Math.PI))
  sheet(false)
  const turned=at(nx/4)
  assert(Math.abs(sunlight[2]-turned[3])<.00001 && Math.abs(sunlight[3]-turned[2])<.00001)
  // A single raised corner is outside the patch centres. Only rays ending
  // at that vertex may cast a front-side shadow. Check both scanline ends,
  // including the final partial vector, against the analytic horizon.
  const horizon=new Float32Array(api.memory.buffer,ao,2*count)
  for(const end of [0,nx]){
    sheet(false)
    p[3*end+2]=.1
    api.horizons(ptr,np,ao,nx,ny,sp)
    for(let y=0;y<=ny;y++)for(let x=0;x<=nx;x++){
      const dx=Math.abs(x-end),k=Math.max(dx,y)
      const reaches=(dx===0 || y===0 || dx===y) && (k===2 || k===4 || k===8)
      const distance=Math.sqrt((dx*LENGTH/nx)**2+(y*WIDTH/ny)**2+.01001)
      const hi=reaches ? .1*Math.max(0,1/distance-.72) : 0
      assert(Math.abs(horizon[2*(y*(nx+1)+x)]-(1-.108*hi))<1e-5,
        'Incorrect shadow near the raised corner '+end+' at '+x+','+y)
    }
  }
  console.log(nx+'×'+ny,'key visibility open / under fold',flat[0],lower[0].toFixed(3),'reverse',lower[1].toFixed(3))
}
