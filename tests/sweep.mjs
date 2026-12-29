import { pressurePath } from './air-path.mjs'
import { readFile } from 'node:fs/promises'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'
import assert from 'node:assert/strict'

const {instance:{exports:cloth}}=await WebAssembly.instantiate(
  await readFile(process.argv[2]||new URL('../public/wind.wasm',import.meta.url)),
  {env:{abort(){throw Error('WASM abort')}}})
const frames=Number(process.argv[3]||900)
assert(Number.isInteger(frames)&&frames>0)
function check(nx,ny){
  const dx=LENGTH/nx,dy=WIDTH/ny,stride=(nx+1)*3,n=stride*(ny+1)
  const addr=cloth.__new(n*4,1),p=new Float32Array(cloth.memory.buffer,addr,n)
  const touch=process.argv.includes('--brush')?pressurePath(nx,ny,p):null
  let peak=0,peakAcross=0,angle=0,where='',when='',who='',bad=0
  for(let frame=0;frame<frames;frame++){
    const t=frame*15/frames
    cloth.shape(addr,nx,ny,t,0,0)
    touch?.(t,15/frames)
    let crossed=false
    function corner(k,d,i,j){
      const x=p[k+3*d]-p[k],y=p[k+3*d+1]-p[k+1],z=p[k+3*d+2]-p[k+2]
      const u=p[k+stride*d]-p[k],v=p[k+stride*d+1]-p[k+1],w=p[k+stride*d+2]-p[k+2]
      const l=Math.sqrt(x*x+y*y+z*z),m=Math.sqrt(u*u+v*v+w*w)
      const warp=Math.abs(l/dx-1)*100,weft=Math.abs(m/dy-1)*100,dot=Math.abs(x*u+y*v+z*w)/(l*m)
      if(!Number.isFinite(warp+weft+dot))throw Error('Invalid geometry at '+frame)
      if(warp>peak){peak=warp;where=[t.toFixed(4),i,j].join('/')}
      if(weft>peakAcross){peakAcross=weft;who=[t.toFixed(4),i,j].join('/')}
      if(dot>angle){angle=dot;when=[t.toFixed(4),i,j].join('/')}
      if(warp>3||weft>3||dot>.173648178)crossed=true
    }
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const k=j*stride+i*3
      corner(k,1,i,j)
      corner(k+stride+3,-1,i+1,j+1)
    }
    if(crossed)bad++
  }
  console.log(nx+' by '+ny+', '+frames+' times. Warp '+peak.toFixed(3)+'% at '+where+
    ', weft '+peakAcross.toFixed(3)+'% at '+who+', shear '+(Math.asin(angle)*180/Math.PI).toFixed(3)+'° at '+when+
    '. Above target on '+bad+' samples.')
  return bad
}
const failed=check(144,72)+check(216,104)
assert.equal(failed,0,'The shawl must retain its length and resist excessive shear throughout the 15 seconds.')
