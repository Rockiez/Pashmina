// Average the balanced 1+4 pair over the ACTUAL resolved warp and
// weft distributions. The screen cannot tell which sub-pixel cross
// section it sees. It can still resolve the angle of a broad highlight.
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { DataUtils } from 'three/webgpu'
import { directionSample,pairFromSamples } from '../../tests/ply-balanced.mjs'
import { yarnHeights,COURSES } from '../../materials/cashmere/yarn-relief.js'
import { opticalAtlas,ATLAS_WIDTH,GAUGE } from '../../materials/cashmere/optics/optical-atlas.js'
import { plyLayout } from '../../materials/cashmere/optics/ply-data.js'
const { PI,cos,sin,abs }=Math
const nt=47,na=21,mt=(nt+1)/2,ma=(na+1)/2
const w=nt*na,h=mt*ma
const grid=new Float64Array(w*h*4)
const nh=16,weights=new Float64Array(nh+1),radius=new Float64Array(nh+1)
const soft=x=>{const u=Math.max(0,Math.min(1,x));return u*u*(3-2*u)}
const cloth=yarnHeights(true),atlas=opticalAtlas().image.data
const add=(v,weight)=>{
  const i=Math.floor(nh*Math.min(1,v))
  weights[i]+=weight
  radius[i]+=Math.min(1,v)*weight
}
for(let j=0;j<GAUGE;j++)for(let i=0;i<GAUGE;i++){
  const k=((j+1)*ATLAS_WIDTH+i+1025)*4
  const a=(i+.5)*COURSES/GAUGE+DataUtils.fromHalfFloat(atlas[k])
  const b=(j+.5)*COURSES/GAUGE+DataUtils.fromHalfFloat(atlas[k+1])
  const x=abs(a-Math.round(a)),y=abs(b-Math.round(b))
  const ru=DataUtils.fromHalfFloat(atlas[k+2]),rv=DataUtils.fromHalfFloat(atlas[k+3])
  const u=soft((ru+.086-y)/.202)*soft((.5-y)/.076)
  const v=soft((rv+.085-x)/.201)*soft((.5-x)/.076)
  const both=u*v,hit=u+v-both
  const warp=hit>1e-6?(u-.5*both)/hit:.5
  add(y/ru,warp)
  add(x/rv,1-warp)
}
cloth.dispose()
for(let i=0;i<=nh;i++){
  radius[i]/=weights[i]
  weights[i]/=GAUGE*GAUGE
}
const index=(theta,alpha)=>theta+nt*alpha
const desc=(i,n)=>(i/(n-1)-.5)*PI
const dirs=[]
for(let j=0;j<na;j++)for(let i=0;i<nt;i++){
  const t=desc(i,nt),a=desc(j,na)
  dirs.push([sin(a)*cos(t),cos(a)*cos(t),sin(t)])
}
function hat(n,fn){
  const a=new Float64Array(n)
  for(let j=0;j<n-1;j++)for(let k=0;k<512;k++){
    const v=(k+.5)/512,u=j+v
    const w=fn(desc(u,n))*PI/(n-1)/512
    a[j]+=w*(1-v);a[j+1]+=w*v
  }
  return a
}
const wt=hat(nt,t=>cos(t)**2),wa=hat(na,cos)
const measures=dirs.map((_,k)=>wt[k%nt]*wa[Math.floor(k/nt)]/PI)
const fold=(i,m)=>abs(i-m+1)
const row=k=>fold(k%nt,mt)+mt*fold(Math.floor(k/nt),ma)
const rows=dirs.map((_,i)=>row(i))
function at(i,j){
  const x=i%nt<mt-1?nt-1-j%nt:j%nt
  const y=i/nt<ma-1?na-1-Math.floor(j/nt):Math.floor(j/nt)
  return 4*(rows[i]*w+index(x,y))
}
const reports=[]
for(const multi of [false,true]){
  const params={multi,lobes:4,balanced:true}
  const base=multi?2:0
  for(let m=0;m<=nh;m++)for(const side of [-1,1]){
    const entries=dirs.map(wi=>directionSample(wi,radius[m]*side,multi,4))
    const amount=weights[m]*.5
    for(let y=0;y<h;y++){
      const i=index(y%mt+mt-1,Math.floor(y/mt)+ma-1)
      for(let x=0;x<w;x++){
        const f=pairFromSamples(entries[i],entries[x],params)
        const k=(y*w+x)*4+base
        grid[k]+=amount*f.r;grid[k+1]+=amount*f.t
      }
    }
  }
  for(const channel of [base,base+1]){
    // Make the pair exactly invariant under exchange AND simultaneous
    // sign changes at the zero axes. Projected quadrature integrates
    // the linear hat functions, not merely the samples at their nodes.
    const temp=grid.slice()
    function mirror(i,bits){
      return index(bits&1?nt-1-i%nt:i%nt,bits&2?na-1-Math.floor(i/nt):Math.floor(i/nt))
    }
    for(let y=0;y<h;y++)for(let j=0;j<w;j++){
      const i=index(y%mt+mt-1,Math.floor(y/mt)+ma-1)
      let sum=0
      for(let bits=0;bits<4;bits++){
        const a=mirror(i,bits),b=mirror(j,bits)
        sum+=temp[at(a,b)+channel]+temp[at(b,a)+channel]
      }
      grid[4*(y*w+j)+channel]=sum/8
    }
    // Hardware interpolation blurs the angular peak whenever it falls
    // between knots. Cancel the leading h^2/12 curvature error of the
    // linear interpolation basis, in all four angular dimensions.
    // Reduce the correction smoothly in the dark tail to stay positive.
    const raw=grid.slice()
    for(let y=0;y<h;y++)for(let j=0;j<w;j++){
      const i=index(y%mt+mt-1,Math.floor(y/mt)+ma-1)
      const pos=4*(y*w+j)+channel
      const centre=raw[pos]
      function along(a,b,n,stride){
        const s=Math.floor(a/stride)%n
        if(s===0||s===n-1)return 0
        return 2*centre-raw[at(a-stride,b)+channel]-raw[at(a+stride,b)+channel]
      }
      const delta=(along(i,j,nt,1)+along(j,i,nt,1)+along(i,j,na,nt)+along(j,i,na,nt))/12
      grid[pos]=centre+delta/Math.sqrt(1+(delta/(.38*centre+1e-14))**2)
    }
    const f=new Float64Array(h).fill(1),sum=new Float64Array(h)
    let error
    for(let pass=0;pass<50;pass++){
      error=0
      for(let y=0;y<h;y++){
        let value=0
        for(let x=0;x<w;x++)value+=grid[4*(y*w+x)+channel]*measures[x]*f[rows[x]]
        sum[y]=value*f[y]
        error=Math.max(error,abs(1-sum[y]))
      }
      if(error<1e-9)break
      for(let i=0;i<h;i++)f[i]/=Math.sqrt(sum[i])
    }
    if(error>1e-6)throw Error('Angular integral '+error)
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const k=4*(j*w+i)+channel
      grid[k]*=f[j]*f[rows[i]]
    }
    reports.push({channel,error,min:Math.min(...f),max:Math.max(...f)})
  }
}
const bytes=Buffer.alloc(grid.length*2)
const {toHalfFloat,fromHalfFloat}=DataUtils
for(let i=0;i<grid.length;i++){
  const x=grid[i]
  if(!(x>=0&&x<65504))throw Error('Invalid cell '+i)
  const f=toHalfFloat(x)
  bytes.writeUInt16LE(abs(x-fromHalfFloat(f))<=abs(x-fromHalfFloat(f+1))?f:f+1,2*i)
}
const sha256=createHash('sha256').update(bytes).digest('hex')
const metadata={version:2,x:780,y:520,w,h,nt,na,sha256,ply:plyLayout.sha256,radius:[...radius],weights:[...weights]}
writeFileSync(process.argv[2]||'materials/cashmere/optics/average-table.json',JSON.stringify({...metadata,half:bytes.toString('base64')})+'\n')
console.log({metadata,reports})
