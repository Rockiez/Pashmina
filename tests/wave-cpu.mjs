import * as T from 'three/webgpu'
import { waveRegion, writeWaveAtlas, FIBRE_MM, SEGMENT_MM, WAVE_LAST } from '../materials/cashmere/optics/wave-data.js'

const width=1024,total=width*770*4
const full=new Float32Array(total),half=new Uint16Array(total)
writeWaveAtlas(full,width)
writeWaveAtlas(half,width)
const tile=Float32Array.from(half,T.DataUtils.fromHalfFloat)
export function installControl(source){
  writeWaveAtlas(half,width,source)
  tile.set(Float32Array.from(half,T.DataUtils.fromHalfFloat))
}
const levels=Array.from({length:WAVE_LAST+1},(_,i)=>waveRegion(i))
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length
const std=a=>{const m=mean(a);return Math.sqrt(mean(a.map(x=>(x-m)**2)))}
const percentile=(a,u)=>a.toSorted((x,y)=>x-y)[Math.floor((a.length-1)*u)]
const maxAbs=a=>a.reduce((m,x)=>Math.max(m,Math.abs(x)),0)
const stats=a=>({mean:mean(a),std:std(a),p01:percentile(a,.01),p99:percentile(a,.99),max:Math.max(...a)})
const tau=2*Math.PI,frac=a=>a-Math.floor(a),sat=x=>Math.max(0,Math.min(1,x))
const mix=(a,b,t)=>a+(b-a)*t
const smooth=x=>sat(x)**2*(3-2*sat(x))
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const unit=a=>a.map(v=>v/Math.hypot(...a))
const normal=[0,1,0]

// PCG from three/tsl hash, evaluated with exact uint32 products. Directions
// and interpolation below use doubles so this is not a GPU replay.
function pcg(key){
  const s=(Math.imul(key,747796405)+2891336453)>>>0
  const w=Math.imul((s>>>((s>>>28)+4))^s,277803737)
  return Math.fround(((w^(w>>>22))>>>0)/2**32)
}
function address(id,mm){
  const segment=mm/SEGMENT_MM
  const base=Math.imul(id,73856093)+Math.imul(id&1,19349663)
  const phase=k=>{
    const key=base+Math.imul(Math.floor(segment)+k,83492791)
    return [pcg(key),pcg(key^1597334677)]
  }
  const f=smooth(frac(segment))
  return {a:phase(0),b:phase(1),f,scale:1/Math.hypot(1-f,f)}
}
function sample(u,v,phase,level,c,t){
  const {w,h,x,y}=levels[level]
  const p=frac(u+phase[0])*w,q=frac(v+phase[1])*h
  const i=((y+Math.floor(q))*width+x+Math.floor(p))*4+c
  const a=frac(p),b=frac(q),j=i+width*4
  const base=mix(mix(tile[i],tile[i+4],a),mix(tile[j],tile[j+4],a),b)
  const coarse=mix(mix(tile[i+2],tile[i+6],a),mix(tile[j+2],tile[j+6],a),b)
  return mix(base,coarse,t)
}
function reading(w,seed,source,c=0,angular=0){
  const pole=w[0]**2+w[1]**2
  const u=Math.atan2(w[1],pole<1e-9?1:w[0])/tau,v=Math.asin(Math.max(-1,Math.min(w[2],1)))/Math.PI
  const cone=3*(512/tau)**2*(source**2+angular**2/12)
  const lod=Math.min(WAVE_LAST+1,.5*Math.log2(1+cone*(1+1/Math.max(.001,pole))/2))
  const l=Math.min(Math.floor(lod),WAVE_LAST)
  const a=sample(u,v,seed.a,l,c,lod-l),b=sample(u,v,seed.b,l,c,lod-l)
  return (mix(a,b,seed.f)-1)*smooth((pole-.001)/.039)*seed.scale
}
function memory(wi,wo,seed,source){
  const s=wi.map((v,i)=>v+wo[i]),n=dot(s,s)
  const w=s.map((v,i)=>v*2*s[1]/Math.max(n,1e-8)-normal[i])
  return reading(w,seed,source)*smooth((n-.0001)/.0399)
}
function contrast(x,z,defocus=0){
  const count=(1+(x/FIBRE_MM)**2)*(1+(z/SEGMENT_MM)**2)
  return (1-smooth((Math.max(x,z)-.21)/.51))*(1-defocus)*count**(-.25)
}

export { width,full,tile,levels,mean,std,percentile,maxAbs,stats,tau,dot,unit,normal,frac,
  address,sample,reading,memory,contrast }
