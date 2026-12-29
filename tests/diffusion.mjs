import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'

const {instance:{exports:api}}=await WebAssembly.instantiate(
  await readFile(process.argv[2]??new URL('../public/wind.wasm',import.meta.url)),
  {env:{abort(){throw Error('Diffusion abort')}}})

// An overhead key and an edge-on rim on an unoccluded sheet isolate the
// in-plane response. Both faces see exactly complementary irradiance.
api.windowAxes(0,0,1,1,0,0)
for(const [nx,ny] of [[144,72],[216,104]]){
  const count=(nx+1)*(ny+1),cx=nx/2,cy=ny/2
  const pp=api.__new(12*count,1),np=api.__new(12*count,1)
  const hp=api.__new(8*count,1),sp=api.__new(16*count,1)
  const p=new Float32Array(api.memory.buffer,pp,3*count)
  const n=new Float32Array(api.memory.buffer,np,3*count)
  const h=new Float32Array(api.memory.buffer,hp,2*count)
  const s=new Float32Array(api.memory.buffer,sp,4*count)
  const dx=LENGTH/nx,dy=WIDTH/ny
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const id=j*(nx+1)+i
    p[3*id]=i*dx
    p[3*id+1]=j*dy
  }
  function pulse(x,y,side=1){
    const center=y*(nx+1)+x
    // Weight one normal so only it faces the key after the existing
    // nap filter and renormalization. Check the source before measuring.
    for(let i=0;i<count;i++)n[3*i+2]=side*(i===center?1:-.5)
    api.horizons(pp,np,hp,nx,ny,sp)
    let sum=0,u=0,v=0
    const ch=side===1?2:3
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
      const id=j*(nx+1)+i,k=id*4
      assert(Math.abs(side*n[3*id+2]-(id===center?1:-1))<1e-6)
      assert(s[k]===1 && s[k+1]===1 && h[2*id]===1 && h[2*id+1]===1)
      assert(Math.abs(s[k+2]+s[k+3]-1)<1e-6)
      const f=s[k+ch]
      assert(f>=0 && f<=1)
      sum+=f
      u+=f*((i-x)*dx)**2
      v+=f*((j-y)*dy)**2
    }
    assert(Math.abs(sum-1)<1e-6,'Pulse energy must be conserved even at the hems')
    assert(s[center*4+ch]>.75,'Excessive smoothing of local detail')
    return [Math.sqrt(u),Math.sqrt(v)]
  }
  const plain=pulse(cx,cy)
  for(const rho of [.75,1,1.5]){
    s.fill(rho,0,count)
    api.yarnDensity(sp,nx,ny)
    for(const side of [1,-1]){
      const [u,v]=pulse(cx,cy,side)
      assert(Math.abs(u*rho-.0096)<1e-6 && Math.abs(v*rho-.0048)<1e-6,
        'Incorrect warp or weft RMS reach in scene units')
    }
  }
  // Packing changes partway across one piece. The left edge of the
  // illuminated vertex should pass more light than its denser right edge.
  for(let i=0;i<count;i++)s[i]=i%(nx+1)<cx ? .75 : 1.5
  api.yarnDensity(sp,nx,ny)
  pulse(cx,cy)
  const center=4*(cy*(nx+1)+cx)+2
  assert(s[center-4]>1.4*s[center+4])
  pulse(0,0)
  pulse(nx,ny,-1)
  api.yarnDensity(0,nx,ny)
  assert.deepEqual(pulse(cx,cy),plain)
  console.log(nx+'×'+ny,'warp / weft RMS (mm)',...plain.map(x=>(x*250).toFixed(3)))
}
