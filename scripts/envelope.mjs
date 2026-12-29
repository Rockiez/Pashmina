import { CAMERA_DISTANCE as lens } from '../materials/cashmere/dimensions.js'
import { pixelsPerUnit as scale } from './air-poses.mjs'
import { track,centreX,centreY } from './travel.mjs'

// Match the evolving outline by applying broad, smoothed corrections to
// the force field, never scaling a solved surface or zooming the camera.
export function steer(cloth,pos,amount) {
  const n=+cloth.frames,stride=pos.length/n
  const ref=new Float32Array(cloth.memory.buffer,cloth.target(),pos.length)
  const adjust=[]
  for(let k=0;k<n;k++){
    const x0=k*stride,x1=x0+stride
    const v=track[Math.round(k*450/n)]
    const dx=((v.left+v.right)*.5-centreX)/scale
    const dy=(centreY-(v.top+v.bottom)*.5)/scale
    let l=Infinity,r=-Infinity,t=-Infinity,b=Infinity
    for(let j=x0;j<x1;j+=3){
      const q=1/(1-pos[j+2]/lens)
      const x=(pos[j]+dx)*q,y=(pos[j+1]+dy)*q
      l=Math.min(l,x);r=Math.max(r,x);t=Math.max(t,y);b=Math.min(b,y)
    }
    // Adjust the horizontal distribution within the silhouette. Distinct
    // branches can coexist at the same height, so use the full strip width
    // as well as its centre. A faint or unobserved tip exerts little force.
    const samples=v.bands.map(()=>({n:0,x:0,lo:Infinity,hi:-Infinity}))
    for(let j=x0;j<x1;j+=3){
      const q=1/(1-pos[j+2]/lens)
      const x=(pos[j]+dx)*q-(l+r)/2,y=(pos[j+1]+dy)*q
      const strip=samples[Math.max(0,Math.min(6,Math.floor((t-y)*7/(t-b))))]
      strip.x+=x; strip.n++
      strip.lo=Math.min(strip.lo,x);strip.hi=Math.max(strip.hi,x)
    }
    const profile=samples.map(({x,n,lo,hi},index)=>{
      const band=v.bands[index]
      if(!n||!band)return [0,0,0]
      const confidence=Math.min(1,band.fill/9,n/65)
      const d=(band.x-(v.left+v.right)/2)/scale-x/n
      const change=(band.span/scale+.02)/Math.max(.4,hi-lo)-1
      return [confidence*Math.max(-.7,Math.min(.7,d)),confidence*Math.max(-.52,Math.min(.4,change)),x/n]
    })
    const width=v.right-v.left
    // A narrow waist or fluttering tip is more easily lost to smoothing.
    const dw=((width-2.4)/scale-(r-l))*(1.18+Math.min(.42,Math.max(-.06,(51-width)/32)))
    const dh=((v.bottom-v.top-1)/scale-(t-b))*1.13
    adjust.push([dw/(r-l),dh/(t-b),dw+dh,profile,dx,dy,(l+r)/2,t,t-b])
  }
  for(let k=0;k<n;k++){
    const smooth=channel=>{
      let sum=0,mass=0
      for(let j=-5;j<=5;j++){
        const w=Math.exp(-j*j/3.4)
        sum+=w*adjust[(k+j+n)%n][channel];mass+=w
      }
      return amount*sum/mass
    }
    const a=smooth(0),b=smooth(1),c=smooth(2)
    const [,,,profile,dx,dy,mid,high,height]=adjust[k]
    const field=Array.from({length:33},(_,i)=>{
      let u=0,v=0,z=0,sum=0
      for(let t=-3;t<=3;t++)for(let h=0;h<profile.length;h++){
        const w=Math.exp(-.19*t*t-.64*(i/32*7-.5-h)**2)
        const band=adjust[(k+n+t)%n][3][h]
        u+=w*band[0];v+=w*band[1];z+=w*band[2];sum+=w
      }
      return [u/sum,v/sum,z/sum]
    })
    for(let j=k*stride;j<(k+1)*stride;j+=3){
      const q=1/(1-pos[j+2]/lens)
      const s=Math.max(0,Math.min(31.99999,(high-(pos[j+1]+dy)*q)*32/height))
      const i=Math.floor(s),f=s-i
      const at=c=>field[i][c]*(1-f)+field[i+1][c]*f
      const correction=.29*at(0)+.43*at(1)*((pos[j]+dx)*q-mid-at(2))
      const u=Math.abs(((j-k*stride)/3%(+cloth.cols+1)) / +cloth.cols-.5)*2
      const free=.84+.56*u*u
      ref[j]+=a*pos[j]*free+amount*correction/q
      ref[j+1]+=b*pos[j+1]*free
      ref[j+2]-=c*.078*pos[j+2]
    }
    // Internal shape changes cannot translate the entire object. Translation
    // is solved separately from the observed ascent and drift in travel.mjs.
    for(let axis=0;axis<3;axis++){
      let mean=0
      for(let j=k*stride+axis;j<(k+1)*stride;j+=3)mean+=ref[j]
      mean*=3/stride
      for(let j=k*stride+axis;j<(k+1)*stride;j+=3)ref[j]-=mean
    }
  }
}
