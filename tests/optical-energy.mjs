import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { DataUtils } from 'three/webgpu'
import { slabMass,depthMM as D,medium,vertical,horizontal,reversePort,conditional,
  reversal,layers,finitePath,tileSize as n,absorptionExtent,reverseExtent } from '../materials/cashmere/optics/transport.js'
import { targets,palette } from '../materials/cashmere/optics/pigments.js'
import table from '../materials/cashmere/optics/layer-table.json' with {type:'json'}
import { launch,stratify,uniformSamples } from './optical-photons.mjs'
const N=120000,seed=120159,stats=[],rng=uniformSamples(seed)
function equal(a,b,tol=2e-11){
  assert(Math.abs(a-b)<tol,'Residual '+(a-b)+' vs '+tol)
}
const dry=medium(0,0,12),mirror={R:1,T:0,Rrev:1,Trev:0,C:0}
equal(dry.C,1)
equal(dry.T,1)
equal(medium(.28,5,1/5.28).C,1/Math.E)
equal(vertical(mirror,mirror).R,1)
equal(vertical(dry,dry).T,1)
equal(conditional(mirror,mirror).T,0)
assert.throws(()=>horizontal([[-1,dry],[2,mirror]]))
for(const e of [1e-6,1e-12,1e-15]){
  const p={R:1-e,T:e,Rrev:1-e,Trev:e,C:0},q=vertical(p,p)
  equal(q.R+q.T,1)
  equal(q.T,e/(2-e))
}
for(const ratio of [.58,1,1.41])for(const contact of [-.012,-.003,0,.008,.015]){
  const {d,rho}=slabMass({ratio,packing:1.04,contact})
  equal(d*rho,ratio*D*1.04)
  assert(d>0&&rho>0)
}
const bytes=Buffer.from(table.half,'base64')
const row=Float32Array.from(new Uint16Array(bytes.buffer,bytes.byteOffset,bytes.length/2),x=>DataUtils.fromHalfFloat(x))
export function halfResponse(k,b,tile){
  const x=Math.sqrt(k/absorptionExtent)*(n-1),y=Math.sqrt(b/reverseExtent)*(n-1)
  const x0=Math.min(n-2,Math.floor(x)),y0=Math.min(n-2,Math.floor(y))
  const u=x-x0,v=y-y0,i=4*(x0+n*tile+3*n*y0)
  function c(j){
    const p=i+j,q=p+12*n
    return (1-v)*((1-u)*row[p]+u*row[p+4])+v*((1-u)*row[q]+u*row[q+4])
  }
  return {R:c(0),Rrev:c(1),T:c(2),Trev:c(2),C:c(3)}
}
let worst=0,white=0,analytic=0,absorption=0,reciprocal=0
for(let i=0;i<13000;i++){
  const k=i%2?absorptionExtent*rng()**2:0,b=reverseExtent*rng()**2
  for(let j=0;j<3;j++){
    const p=layers(k,b,j===1,j===2),h=halfResponse(k,b,j)
    for(const k of ['R','Rrev','T','C']){
      worst=Math.max(worst,Math.abs(p[k]-h[k]))
      assert(h[k]>=0&&h[k]<=1)
    }
    assert(p.R+p.T<=1+1e-11&&p.Rrev+p.Trev<=1+1e-11&&p.T>=p.C-1e-11)
    if(!k){
      equal(p.R+p.T,1)
      equal(p.Rrev+p.Trev,1)
      white=Math.max(white,Math.abs(h.R+h.T-1),Math.abs(h.Rrev+h.Trev-1))
    }
  }
}
assert(white<.001&&worst<.002)
let draw=0 // index for disjoint streams
for(const name in targets){
  const {sigmaA,sigmaS}=palette[name]
  const [R,T]=targets[name]
  for(let i=0;i<3;i++){
    const p=medium(sigmaA[i],sigmaS[i],D)
    equal(R[i],p.R)
    equal(T[i],p.T)
  }
}
for(const name of ['natural','madder','indigo'])for(let c=0;c<3;c++){
  const {sigmaA,sigmaS}=palette[name]
  for(const [mu,density] of [[1,1],[.53,.77],[.025,1.19]])for(const cross of [false,true])for(const side of [-1,1]){
    const d=D*density*finitePath(mu)
    const k=d*sigmaA[c],b=d*sigmaS[c]*reversal
    const a=layers(k,b,cross),g=halfResponse(k,b,+cross)
    const p=side===1?a:reversePort(a),h=side===1?g:reversePort(g)
    const randomSeed=seed+137*++draw
    const measured=launch(stratify(k,b,cross),N,randomSeed,side)
    // Diffuse BSDF under fixed incidence. A normalized anisotropic term
    // integrates to one, not including the discrete straight-through atom.
    let refl=0,trans=0
    for(let v=0;v<48;v++)for(let u=0;u<72;u++){
      const y=(v+.5)/48,x=Math.sqrt(1-y*y)*Math.cos(2*Math.PI*(u+.5)/72)
      const w=y*2/(48*72),proj=Math.sqrt(1-mu*mu)*x
      refl+=w*h.R*(1-.3*proj)
      trans+=w*(h.T-h.C)*(1-.62*proj)
    }
    trans+=h.C
    equal(refl,h.R)
    equal(trans,h.T)
    const residual=refl+trans+measured.A-1
    analytic=Math.max(analytic,Math.abs(residual))
    absorption=Math.max(absorption,...['R','T','C'].map(k=>Math.abs(p[k]-measured[k])))
    stats.push({name,c,mu,density,cross,side,seed:randomSeed,k,b,target:p,table:h,measured,residual})
    assert(Math.abs(residual)<.01)
  }
}
assert(absorption<.01)
for(let i=0;i<5000;i++){
  const a=layers(rng()*3,rng()*4,true),b=layers(rng()*6,rng()*2)
  const x=vertical(a,b),y=vertical(reversePort(b),reversePort(a))
  reciprocal=Math.max(reciprocal,Math.abs(x.R-y.Rrev),Math.abs(x.T-y.Trev),Math.abs(x.T-x.Trev))
}
assert(reciprocal<1e-10)
const confidence=Math.max(...stats.map(s=>(s.measured.A95[1]-s.measured.A95[0])/2))
const summary={N,seed,count:stats.length,photons:N*stats.length,maxResidual:analytic,
  maxPortError:absorption,maxWilson95:confidence,whiteFurnaceHalf:white,maxHalfTable:worst,reciprocal}
console.log(JSON.stringify(summary))
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify({summary,stats},null,2)+'\n')
