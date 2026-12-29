// Independent holdout for the runtime velocity UBO at intermediate
// delays. Compare its two temporal samples against the solver directly,
// including the secondary grid and shot blends absent in the fit.
import assert from 'node:assert/strict'
import { readFile,writeFile,mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { generator } from '../materials/cashmere/cashmere.js'
import { SOURCE_SECONDS } from '../src/timing.js'
import { fuzzFlow,shortDelay,longDelay } from '../materials/cashmere/optics/fuzz-flow.js'
import table from '../materials/cashmere/optics/fuzz-flow.json' with {type:'json'}

const dir=process.argv.find(v=>v.startsWith('--out='))?.slice(6)||
  join(tmpdir(),'pashmina-raywave','traces','fuzz')
const bytes=await readFile(new URL('../public/wind.wasm',import.meta.url))
const field=fuzzFlow()
const {cols,rows}=table
const nodes=(cols+1)*(rows+1),steps=100,dt=1/120
const lenses=[{flight:0,detail:0},{flight:1,detail:0},{flight:0,detail:1},
  {flight:.35,detail:.27}]
const seed=938121
const result={seed,steps,dt,lenses,shortDelay,longDelay,grids:[]}
function norm(){
  let reference=0,squares=0
  const errors=[]
  const add=(d,p)=>{
    errors.push(Math.sqrt(d))
    reference+=p
    squares+=d
  }
  const record=()=>{
    errors.sort((a,b)=>a-b)
    return {samples:errors.length,relativeRms:Math.sqrt(squares/reference),rms:Math.sqrt(squares/errors.length),
      p95:errors[Math.ceil(errors.length*.95)-1],maximum:errors.at(-1)}
  }
  return {add,record}
}
for(const [nx,ny] of [[216,104],[144,72]]){
  const {instance:{exports:api}}=await WebAssembly.instantiate(bytes,{env:{abort(){throw Error('Drape aborted')}}})
  const n=(nx+1)*(ny+1)*3
  const p=api.__new(n*4,1),q=api.__new(n*4,1)
  const A=new Float32Array(api.memory.buffer,p,n),B=new Float32Array(api.memory.buffer,q,n)
  const total=norm(),hem=norm(),lags=Array.from({length:5},norm),random=generator(seed)
  for(let j=0;j<steps;j++){
    const k=j%lags.length,u=k/(lags.length-1)
    const lens=lenses[j%lenses.length]
    const t=(j+.743)/steps*SOURCE_SECONDS
    const delayed=t-(shortDelay+u*(longDelay-shortDelay))
    api.shape(p,nx,ny,delayed-dt,lens.flight,lens.detail)
    api.shape(q,nx,ny,delayed+dt,lens.flight,lens.detail)
    field.advance(t,lens,1)
    for(let i=0;i<600;i++){
      const onHem=i%2===0,x=Math.round(random()*nx),y=onHem?(i%4?0:ny):Math.round(random()*ny)
      const a=x*cols/nx,b=y*rows/ny
      const col=Math.min(cols-1,Math.floor(a)),row=Math.min(rows-1,Math.floor(b))
      const du=a-col,dv=b-row,base=col+(cols+1)*row
      let d=0,power=0
      for(let c=0;c<3;c++){
        const read=offset=>{
          const id=base+offset
          const value=k=>Math.fround(field.data[id+k].getComponent(c))
          return (1-du)*((1-dv)*value(0)+dv*value(cols+1))+du*((1-dv)*value(1)+dv*value(cols+2))
        }
        const i=3*(x+y*(nx+1))+c,expected=(B[i]-A[i])/(2*dt)
        const v=read(0)*(1-u)+read(nodes)*u
        d+=(v-expected)**2
        power+=expected**2
      }
      total.add(d,power)
      lags[k].add(d,power)
      if(onHem)hem.add(d,power)
    }
  }
  const report={nx,ny,total:total.record(),hem:hem.record(),delays:lags.map(m=>m.record())}
  result.grids.push(report)
  console.log(nx,ny,report)
  assert(report.total.relativeRms<.1&&report.hem.relativeRms<.1)
  for(const delay of report.delays)assert(delay.relativeRms<.1)
}
if(process.argv.includes('--save')){
  await mkdir(dir,{recursive:true})
  await writeFile(join(dir,'delayed.json'),JSON.stringify(result,null,2)+'\n')
}
