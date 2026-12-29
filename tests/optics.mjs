import assert from 'node:assert/strict'
import { DataUtils, HalfFloatType, LinearFilter } from 'three/webgpu'
import { sheenTable } from '../materials/cashmere/sheen.js'

const lut=sheenTable()
const {data,width,height}=lut.image
assert.equal(lut.type,HalfFloatType)
assert.equal(width,32)
assert.equal(height,32)
assert.equal(lut.minFilter,LinearFilter)
assert.equal(lut.magFilter,LinearFilter)
const coeff=(x,y,channel)=>DataUtils.fromHalfFloat(data[4*(y*width+x)+channel])
for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const [a,b,r,alpha]=[0,1,2,3].map(c=>coeff(x,y,c))
  // The source fit uses zeros in near-black entries at almost zero
  // roughness. The sampled domain is well to the right of these entries.
  const unused=x<4 && !a && !b && r<.000003
  assert(unused || (a>0 && Number.isFinite(a) && Number.isFinite(b)),'Invalid lobe transform')
  assert(r>=0 && r<=1 && alpha===1,'Out of range albedo')
}
// Two anchor cells also catch a transposed table. At this roughness the
// coat reflects a much larger fraction of the available light at grazing.
assert(Math.abs(coeff(19,0,2)-.696364)<.001)
assert(Math.abs(coeff(19,31,2)-.055889)<.001)
assert(Math.abs(coeff(19,6,1)+.128013)<.001)

// Integrate the independent vector form of the transformed cosine over
// solid angle. Include both ends of the actual roughness range, where
// the small denominator safeguard in the real-time shader matters most.
function sample(roughness,cosine,k){
  const u=roughness*31,v=cosine*31,x=Math.min(30,Math.floor(u)),y=Math.min(30,Math.floor(v))
  const row=j=>coeff(x,j,k)*(x+1-u)+coeff(x+1,j,k)*(u-x)
  return row(y)*(y+1-v)+row(y+1)*(v-y)
}
const polar=256,azimuth=144
const table=Array.from({length:azimuth},(_,i)=>{
  const phi=(i+.5)*Math.PI*2/azimuth
  return [Math.cos(phi),Math.sin(phi)]
})
let worst=0,cases=0
for(const rough of [.38,.47,.51,.57,.64,.78,.85,.91])for(const view of [0,.04,.17,.29,.67,.98,1]){
  const a=sample(rough,view,0),b=sample(rough,view,1)
  const albedo=sample(rough,view,2)
  let sum=0
  for(let j=0;j<polar;j++){
    const z=(j+.5)/polar,radial=Math.sqrt(1-z*z)
    for(const [cos,sin] of table){
      const x=a*radial*cos+b*z,y=a*radial*sin
      const norm=x*x+y*y+z*z
      sum+=z*(a/Math.max(.02,norm))**2
    }
  }
  const integral=sum*2/(polar*azimuth)
  worst=Math.max(worst,Math.abs(1-integral))
  assert(Math.abs(1-integral)<.002,'LTC normalization at roughness '+rough+' and view '+view)
  cases++
  const coating=.88*albedo
  assert(Math.abs(1-(1-coating+coating*integral))<.001,'White furnace at unit body reflectance')
}
console.log('LTC sheen —',cases,'incident configurations, worst normalization error',worst.toFixed(6))
lut.dispose()
