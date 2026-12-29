// node scripts/optics/fuzz-velocity.mjs [--quick|--check] [--out=<directory>]
// Sample the existing drape, with no changes to the solver or its build.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SOURCE_SECONDS } from '../../src/timing.js'
import { generator } from '../../materials/cashmere/cashmere.js'

const quick=process.argv.includes('--quick')
const dir=process.argv.find(v=>v.startsWith('--out='))?.slice(6)||
  join(tmpdir(),'pashmina-raywave','traces','fuzz')
await mkdir(dir,{recursive:true})
const bytes=await readFile(new URL('../../public/wind.wasm',import.meta.url))
const hash=v=>createHash('sha256').update(v).digest('hex')
const {instance:{exports:api}}=await WebAssembly.instantiate(bytes,{env:{abort(){throw Error('Wind aborted')}}})
const nx=216,ny=104,frames=quick?60:180,dt=1/90
const count=(nx+1)*(ny+1)*3
const p=api.__new(count*4,1),q=api.__new(count*4,1)
const before=new Float32Array(api.memory.buffer,p,count)
const after=new Float32Array(api.memory.buffer,q,count)
const velocity=new Float32Array(count)
function load(t,flight=0,detail=0){
  api.shape(p,nx,ny,t-dt,flight,detail)
  api.shape(q,nx,ny,t+dt,flight,detail)
  for(let i=0;i<count;i++)velocity[i]=(after[i]-before[i])/(2*dt)
}
function field(cols,rows){
  const stride=(cols+1)*(rows+1)*3
  return {cols,rows,stride,max:0,buffer:new Float32Array(stride*frames)}
}
const fields=[field(12,4),field(18,8),field(24,8),field(36,13)]
for(let frame=0;frame<frames;frame++){
  load(frame*SOURCE_SECONDS/frames)
  for(const f of fields){
    let k=frame*f.stride
    for(let y=0;y<=f.rows;y++)for(let x=0;x<=f.cols;x++){
      const i=3*((nx+1)*Math.round(y*ny/f.rows)+Math.round(x*nx/f.cols))
      for(let d=0;d<3;d++){
        f.max=Math.max(f.max,Math.abs(velocity[i+d]))
        f.buffer[k++]=velocity[i+d]
      }
    }
  }
}
for(const f of fields){
  f.scale=f.max/127
  f.signed=Int8Array.from(f.buffer,v=>Math.round(v/f.scale))
  f.errors=[];f.hem=[];f.power=0;f.residual=0;f.hemPower=0;f.hemResidual=0
}
function interpolate(f,frame){
  const j=Math.floor(frame),h=frame-j,n=f.stride
  const i=k=>(j+k+frames)%frames*n
  const a=i(-1),b=i(0),c=i(1),d=i(2)
  const w=-.5*h*(1-h)**2,z=-.5*h*h*(1-h)
  const u=1-h-2*w+z,v=h+w-2*z
  const out=new Float32Array(n),src=f.signed
  for(let k=0;k<n;k++)out[k]=f.scale*(w*src[a+k]+u*src[b+k]+v*src[c+k]+z*src[d+k])
  return out
}
const trials=quick?8:96
const reference=[]
for(let k=0;k<trials;k++){
  const t=SOURCE_SECONDS*(k+.317)/trials
  const flight=Number(k%3===1),detail=Number(k%3===2)
  load(t,flight,detail)
  const w=2*Math.PI/SOURCE_SECONDS,phase=t*w
  const time=t+flight*.31*Math.sin(2*phase)+detail*.46*Math.sin(phase)
  const rate=1+flight*.62*w*Math.cos(2*phase)+detail*.46*w*Math.cos(phase)
  for(const f of fields){
    const s=interpolate(f,time*frames/SOURCE_SECONDS)
    const rnd=generator(k+80419)
    for(let r=0;r<600;r++){
      const hem=r%2===0,x=Math.round(nx*rnd()),y=hem?(r%4?0:ny):Math.round(ny*rnd())
      const a=x/nx*f.cols,b=y/ny*f.rows
      const i=Math.min(f.cols-1,Math.floor(a)),j=Math.min(f.rows-1,Math.floor(b))
      const u=a-i,v=b-j,m=(f.cols+1)*3
      let diff=0,power=0
      for(let d=0;d<3;d++){
        const l=3*i+m*j+d
        const fit=rate*((1-v)*((1-u)*s[l]+u*s[l+3])+v*((1-u)*s[l+m]+u*s[l+m+3]))
        const truth=velocity[(x+y*(nx+1))*3+d]
        diff+=(fit-truth)**2;power+=truth**2
      }
      f.errors.push(Math.sqrt(diff))
      f.power+=power;f.residual+=diff
      if(hem){f.hem.push(Math.sqrt(diff));f.hemPower+=power;f.hemResidual+=diff}
    }
  }
}
for(const f of fields){
  const quantiles=list=>{
    list.sort((a,b)=>a-b)
    return [0.5,.95,.99,1].map(x=>list[Math.ceil(x*list.length)-1])
  }
  reference.push({grid:[f.cols+1,f.rows+1],bytes:f.signed.byteLength,peak:f.max,
    samples:f.errors.length,rms:Math.sqrt(f.residual/f.errors.length),
    relativeRms:Math.sqrt(f.residual/f.power),errors:quantiles(f.errors),
    hemRelativeRms:Math.sqrt(f.hemResidual/f.hemPower),hemErrors:quantiles(f.hem)})
}
const {cols,rows,scale,signed,buffer}=fields[2]
const result={source:hash(bytes),nx,ny,dt,frames,cols,rows,scale,sha256:hash(signed)}
console.log(JSON.stringify({...result,reference},null,2))
await writeFile(join(dir,quick?'velocity-quick.json':'velocity.json'),JSON.stringify({...result,reference},null,2)+'\n')
if(!quick){
  await writeFile(join(dir,'velocity.f32'),buffer)
  const base64=Buffer.from(signed.buffer).toString('base64')
  const output=new URL('../../materials/cashmere/optics/fuzz-flow.json',import.meta.url)
  const data=JSON.stringify({...result,base64})+'\n'
  if(process.argv.includes('--check')){
    if(data!==await readFile(output,'utf8'))throw Error('Rebuild fuzz-flow.json')
  }else await writeFile(output,data)
}
