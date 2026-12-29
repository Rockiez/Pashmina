// Rest-space strain is frame indifferent. A camera turn, rigid motion or
// a stretched patch must not turn on the small creases.
import assert from 'node:assert/strict'
import { BufferAttribute, BufferGeometry } from 'three/webgpu'
import { projectedSlack,attachSlack } from '../src/crease-weights.js'
import { creaseField,creasedVariation } from '../materials/cashmere/optics/crease-relief.js'
import { LENGTH,WIDTH } from '../materials/cashmere/dimensions.js'
import { filtered } from '../materials/cashmere/cashmere.js'

for(const [nx,ny] of [[216,104],[144,72]]){
  const N=(nx+1)*(ny+1)
  const positions=new Float32Array(N*3)
  function probe(sx,sy,shear=0,angle=0){
    const a=Math.cos(angle),b=Math.sin(angle)
    for(let y=0;y<=ny;y++)for(let x=0;x<=nx;x++){
      const i=(y*(nx+1)+x)*3
      const u=(x/nx-.5)*LENGTH*sx+(y/ny-.5)*WIDTH*shear,v=(y/ny-.5)*WIDTH*sy
      positions[i]=1+a*u-b*v
      positions[i+1]=.8*(b*u+a*v)-.8
      positions[i+2]=.6*(b*u+a*v)+3
    }
    const amplitudes=new Uint8Array(N*4)
    projectedSlack(positions,nx,ny,amplitudes)
    return amplitudes
  }
  for(const angle of [0,.22,1.75,Math.PI]){
    for(const stretch of [1,1.004,1.1])
      assert(probe(stretch,stretch,0,angle).every(x=>x===0),'Tension or rigid motion caused buckling')
    const a=probe(.984,1,0,angle),b=probe(1,.984,0,angle)
    const c=probe(1,1,.02,angle),d=probe(1,1,-.02,angle)
    for(let i=0;i<N*4;i+=4){
      assert(a[i]>210&&b[i+1]>210&&a[i+1]===0&&b[i]===0)
      assert(a[i+2]>120&&Math.abs(a[i+2]-a[i+3])<=1)
      assert(c[i+2]===0&&d[i+3]===0&&c[i+3]>155&&d[i+2]>155)
      assert(Math.abs(c[i+3]-d[i+2])<=1)
    }
  }
  let prev=0
  for(let i=0;i<90;i++){
    const q=probe(1-i*.00025,1)[4*Math.floor(N/2)]
    assert(q>=prev&&q-prev<9,'Slack response has a step or reversal')
    prev=q
  }
  const master=probe(.98,1)
  const source=new BufferGeometry(),shell=new BufferGeometry()
  source.setAttribute('position',new BufferAttribute(positions,3))
  shell.setAttribute('position',new BufferAttribute(new Float32Array((2*N+40)*3),3))
  const update=attachSlack(shell,source,nx,ny,N)
  update()
  const attr=shell.getAttribute('slack')
  assert(attr.normalized)
  for(const start of [0,4*N])assert.deepEqual(attr.array.subarray(start,start+4*N),master)
  assert(attr.array.subarray(8*N).every(v=>v===0))
  probe(1.01,1)
  update()
  assert(attr.array.every(v=>v===0),'Residual creases after stretching')
  assert.equal(attr.version,2)
}

const {sample,w,h}=creaseField()
assert.deepEqual(sample,creaseField().sample,'Sliding pattern across restarts')
assert(Math.abs(h/w-WIDTH/LENGTH)<.001)
const stats=[]
for(let d=0;d<4;d++){
  let sum=0,q=0,t=0
  for(let i=d;i<sample.length;i+=4){
    const x=sample[i]
    sum+=x;q+=x*x
    if(i+4<sample.length)t+=x*sample[i+4]
  }
  const mean=sum/(w*h),rms=Math.sqrt(q/(w*h))
  assert(Math.abs(mean)<.002&&rms>.13&&rms<.45&&t/q>.7)
  stats.push([mean,rms,t/q].map(x=>+x.toFixed(5)))
}
// The added packed layers must preserve the original dye at every texel,
// without sharing a clamp boundary with the strain field.
const width=512,height=149
const src=Uint8Array.from({length:width*height*4},(_,i)=>(i*97+(i>>>7))&255)
const {map}=creasedVariation(filtered(src,width,height))
const {data,width:W,height:H}=map.image
assert.equal(W,w)
const top=(H-height-h)/4
assert(top>=16)
for(let y=-top;y<height+top;y++){
  const row=Math.min(height-1,Math.max(0,y))*width*4,at=(y+top)*w*4
  assert.deepEqual(data.subarray(at,at+width*4),src.subarray(row,row+width*4))
  assert.deepEqual(data.subarray(at+width*4,at+width*4+4),src.subarray(row+width*4-4,row+width*4))
}
for(const y of [-1,0,h-1,h]){
  const start=(height+3*top+y)*w*4,sy=Math.max(0,Math.min(y,h-1))*w*4
  for(let i=0;i<w*4;i++){
    const x=sample[sy+i]
    assert.equal(data[start+i],128+Math.round(127*x/Math.hypot(1,x)))
  }
}
map.dispose()
console.log('Local strain, bias, reverse, rest, packed dye OK. [mean,rms,adjacent correlation]',stats)
