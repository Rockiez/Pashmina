// CPU mirror of materials/cashmere/optics/balanced-directions.js pairDirection. All table
// entries are the shipped half floats. Arithmetic after lookup is JS double.
import { DataUtils } from 'three/webgpu'
import table from '../materials/cashmere/optics/balance-table.json' with {type:'json'}
import { plyLayout } from '../materials/cashmere/optics/ply-data.js'
import { plyResponse } from './ply-cpu.mjs'

const {nt,na,nh,w}=table
if(table.ply!==plyLayout.sha256)throw Error('Rebuild balance-table.json for this ply atlas')
const raw=atob(table.half),values=new Float32Array(raw.length/2)
for(let i=0;i<values.length;i++)
  values[i]=DataUtils.fromHalfFloat(raw.charCodeAt(i*2)|(raw.charCodeAt(i*2+1)<<8))
const mix=(a,b,f)=>a+(b-a)*f
const sat=x=>Math.max(0,Math.min(1,x))
const neutral={surface:1,higher:1}

export function balanceFactorsCPU(direction,h,multi=true,lobes=4){
  const row=[2,4,8].indexOf(lobes)
  if(row<0)throw RangeError('Balance table requires 2, 4 or 8 lobes')
  const [x,y,z]=direction
  const a=Math.asin(sat(Math.abs(z)))*(nt-1)*2/Math.PI
  const angle=Math.atan2(h<0?-x:x,Math.max(Math.abs(y),1e-7))
  const b=sat(.5+angle/Math.PI)*(na-1)
  const c=Math.asin(sat(Math.abs(h)))*(nh-1)*2/Math.PI
  const i=Math.min(Math.floor(a),nt-2),j=Math.min(Math.floor(b),na-2),k=Math.min(Math.floor(c),nh-2)
  const start=4*(w*(na*row+j)+nt*k+i)+(multi?2:0)
  function component(offset){
    const line=p=>mix(values[p],values[p+4],a-i)
    const layer=p=>mix(line(p),line(p+w*4),b-j)
    return mix(layer(start+offset),layer(start+offset+4*nt),c-k)
  }
  return [component(0),component(1)]
}

// Cache these records for any repeated incoming or outgoing direction.
export function directionSample(wi,h,multi=true,lobes=4,sigmaA=null){
  const {flux,evaluate}=plyResponse({wi,h,multi,lobes,sigmaA})
  return {wi,flux,evaluate,balance:balanceFactorsCPU(wi,h,multi,lobes)}
}

export function pairFromSamples(a,b,optics,gain=neutral){
  function parts(i,o){
    const f=i.flux.surfaceFraction,p=i.evaluate(o.wi)
    const s=p.surfaceReflection*gain.surface,r=p.higherReflection*gain.higher
    return {r:typeof f==='number'?mix(r,s,f):f.map(x=>mix(r,s,x)),t:p.higherTransmission*gain.higher}
  }
  const front=parts(a,b)
  if(!optics.balanced||optics.direct)return {...front,flux:a.flux}
  const reverse=parts(b,a)
  return {r:(front.r+reverse.r)*(.5*a.balance[0]*b.balance[0]),
          t:(front.t+reverse.t)*(.5*a.balance[1]*b.balance[1]),flux:a.flux}
}

export function pairCPU({wi,wo,h,optics,sigmaA=null,gain=neutral}){
  const {multi,lobes,direct}=optics
  const a=directionSample(wi,h,multi,lobes,direct?sigmaA:null)
  const b=directionSample(wo,h,multi,lobes)
  return pairFromSamples(a,b,optics,gain)
}
