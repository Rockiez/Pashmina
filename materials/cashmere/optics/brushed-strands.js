import { DataUtils } from 'three/webgpu'

// A small patch of the unresolved coat. Positions and curl radii are in
// texels (12 um). Each splat integrates the projected area of a *segment*
// of an irregular circular fibre. Curves are not geometric flyaways.
const N=496
export const texelMM=.012
export const period=N*texelMM
export const strandLevels=[
  [1542,0,496],[1794,500,248],[482,136,124],[610,136,62],[676,136,31]
]
const wrap=x=>(x+N)%N
export function strandData(){
  let s=19233541
  const rand=()=>((s=(Math.imul(s,1664525)+1013904223)>>>0)/4294967296)
  const path=new Float32Array(N*N*4)
  for(let bunch=0;bunch<1170;bunch++){
    const rootX=rand()*N,rootY=rand()*N
    const lift=rand()**1.6
    const orient=rand()<.735?Math.PI*.5:0
    const angle=orient+.26*Math.sin(rootY/N*6.28)+.33*Math.sin(rootX/N*12.566)
      +(rand()-.5)*(.79+lift)
    const count=2+Math.floor(3*rand())
    const radius=(2+rand()*3)*(lift+.35),pulse=rand()*Math.PI*2,arc=rand()-.5
    for(let sibling=0;sibling<count;sibling++){
      const x=rootX+rand()*7,y=rootY+rand()*7,theta=angle+(rand()-.5)*.61
      const dx=Math.cos(theta),dy=Math.sin(theta)
      const reach=19+rand()**1.75*153,steps=Math.ceil(1.66*reach)
      const k=(.013+.004*rand())/texelMM
      const curl=arc*reach*(.13+.43*rand()),a=radius*(.26+.73*rand())
      const pitch=23+rand()*74,phase=pulse+rand()*1.22
      const opacity=.43+rand()*.57
      for(let j=0;j<steps;j++){
        const f=(j+.5)/steps,t=(f-.5)*reach,envelope=4*f*(1-f)
        const p=t*6.283185/pitch+phase
        const bend=curl*envelope+a*Math.sin(p)
        const slope=curl*(4-8*f)/reach+a*6.283185/pitch*Math.cos(p)
        const ax=dx-dy*slope,ay=dy+dx*slope
        const u=x+dx*t-dy*bend,v=y+dy*t+dx*bend
        const ix=Math.floor(u),iy=Math.floor(v)
        const speed=Math.sqrt(1+slope*slope)
        const mass=opacity*Math.min(1,envelope*1.79)*speed*reach/steps*k
        for(let h=iy;h<=iy+1;h++)for(let l=ix;l<=ix+1;l++){
          const area=mass*(1-Math.abs(h-v))*(1-Math.abs(l-u))
          const off=(wrap(l)+N*wrap(h))*4
          path[off]+=area
          path[off+1]+=area*(ax*ax-ay*ay)/(speed*speed)
          path[off+2]+=area*(2*ax*ay)/(speed*speed)
          path[off+3]+=area*lift
        }
      }
    }
  }
  const mean=[0,0,0,0]
  for(let i=0;i<path.length;i+=4){
    const length=path[i],f=-Math.expm1(-length)
    path[i]=f
    for(let j=1;j<4;j++)path[i+j]*=f/Math.max(length,1e-9)
    for(let j=0;j<4;j++)mean[j]+=path[i+j]/(N*N)
  }
  // Centred moments. Prefilter in linear light; when an entire tuft
  // occupies less than a pixel, it simply returns the broad response.
  for(let i=0;i<path.length;i++)path[i]-=mean[i%4]
  return {mean,path}
}
export function writeStrands(buffer,stride){
  let {path,mean}=strandData()
  const toHalf=DataUtils.toHalfFloat
  for(const [ox,oy,n] of strandLevels){
    if(n!==N){
      const low=new Float32Array(n*n*4)
      for(let i=0;i<low.length;i++){
        const x=(i>>2)%n,y=(i>>2)/n|0
        const j=4*(2*x+4*n*y)+i%4
        low[i]=(path[j]+path[j+4]+path[j+8*n]+path[j+8*n+4])*.25
      }
      path=low
    }
    for(let y=-1;y<=n;y++)for(let x=-1;x<=n;x++){
      const i=4*((y+n)%n*n+(x+n)%n)
      const o=4*((y+oy+1)*stride+ox+x+1)
      for(let j=0;j<4;j++)buffer[o+j]=toHalf(path[i+j])
    }
  }
  return mean
}
