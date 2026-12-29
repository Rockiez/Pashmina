// Four genuinely held-out ray distributions, independent of the ASG atlas.
// No Three.js or Node APIs. Elevation is from the XY plane, azimuth from X.
import data from './ply-rays.json' with { type: 'json' }

const [nt,np]=data.bins
const pi=Math.PI,count=nt*np
const latitude=z=>nt*(.5+Math.asin(Math.min(1,Math.max(-1,z)))/pi)-.5
const longitude=(x,y)=>np*Math.atan2(y,x)/(2*pi)-.5
const clamp=i=>Math.min(nt-1,Math.max(0,i))
const wrap=i=>((i%np)+np)%np

// Integrate the interpolating basis itself. In these coordinates
// |N.wo| dω = |sin phi| cos²(theta) dθ dphi. Project R and T separately.
function integral(size,span,weight,edge){
  const a=new Float64Array(size),samples=size*32
  for(let j=0;j<samples;j++){
    const u=(j+.5)/samples,p=size*u-.5,i=Math.floor(p),v=p-i
    const w=weight(span*u)*span/samples
    a[edge(i)]+=w*(1-v)
    a[edge(i+1)]+=w*v
  }
  return a
}
const thetaWeight=integral(nt,pi,t=>Math.sin(t)**2,clamp)
const back=integral(np,2*pi,t=>Math.max(0,Math.sin(t)),wrap)
const forward=integral(np,2*pi,t=>Math.max(0,-Math.sin(t)),wrap)
const index=(i,j)=>clamp(i)*np+wrap(j)

// Match the renderer's conventions. Evaluating a beam-side reflection on
// the opposite side uses the mirrored y, so all three responses are valid.
export function raySlice({index:id=24,multi=true,sigmaA=0}={}){
  const m=data.samples.find(q=>q.index===id&&q.multi===multi)
  const k=data.sigma.indexOf(sigmaA)
  if(!m||k<0)throw RangeError('Held ray indices are 24, 4, 8, 0 and sigmaA is 0, 5 or 15 mm^-1')
  const raw=atob(m.raw)
  const masses=new Float32Array(Uint8Array.from(raw,c=>c.charCodeAt(0)).buffer)
  const surface=new Float64Array(count),higher=new Float64Array(count)
  let ds=0,dh=0,dt=0
  for(let i=0;i<nt;i++){
    const dw=(Math.cos(i*pi/nt)-Math.cos((i+1)*pi/nt))*2*pi/np
    for(let j=0;j<np;j++){
      const a=i*np+j
      surface[a]=masses[a]/dw
      higher[a]=masses[(k+1)*count+a]/dw
      const q=thetaWeight[i]/pi
      ds+=surface[a]*back[j]*q
      dh+=higher[a]*back[j]*q
      dt+=(surface[a]+higher[a])*forward[j]*q
    }
  }
  const [rs,rh,ts,th,clear,absorbed]=m.flux[k]
  const flux={reflection:rs+rh,transmission:ts+th,surfaceFraction:rs/(rs+rh),clear,absorbed}
  const wi=[0,Math.cos(m.theta),Math.sin(m.theta)]
  function density(x,y,z){
    const t=latitude(z),p=longitude(x,y),i=Math.floor(t),j=Math.floor(p),u=t-i,v=p-j
    function sample(a){
      const row=k=>a[index(k,j)]*(1-v)+a[index(k,j+1)]*v
      return row(i)*(1-u)+row(i+1)*u
    }
    return [sample(surface),sample(higher)]
  }
  function evaluate([x,y,z]){
    const [sr,hr]=density(x,Math.abs(y),z)
    const [st,ht]=density(x,-Math.abs(y),z)
    return {surfaceReflection:sr/ds,higherReflection:hr/dh,higherTransmission:(st+ht)/dt}
  }
  return {wi,h:m.h,theta:m.theta,sigmaA,multi,flux,evaluate,
    density:wo=>density(...wo),photons:data.photons,bins:data.bins}
}
