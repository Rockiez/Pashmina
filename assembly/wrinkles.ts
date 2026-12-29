import { LENGTH, WIDTH } from './dimensions'
import { cols, rows } from './pattern'

const nx=2*cols, ny=2*rows, stride=nx+1
const dx=f32(LENGTH)/f32(nx), dy=f32(WIDTH)/f32(ny)
const scratch=new StaticArray<f32>(stride*(ny+1)*3)
let seed:u32=1849
const modes=prepare()
@inline
function random():f32 {
  seed=seed*1664525+1013904223
  return f32(seed>>8)/16777216
}

// Buckling can start on either face. Give the weave a fixed set of weak
// spots, grouped by the direction of shortening. A curved crest and its
// two shoulders integrate to zero across each strip (derivative of
// b * (1-a²-b²)^4). There is no travelling phase or per-frame noise.
function prepare():StaticArray<f32> {
  const modes=new StaticArray<f32>(stride*(ny+1)*4)
  for(let n=0;n<204;n++){
    const family=n%4
    const angle=f32(family)*Mathf.PI*.25+(random()-.5)*.48
    const c=Mathf.cos(angle), s=Mathf.sin(angle)
    const x=random()*f32(nx), y=random()*f32(ny)
    const width:f32=.21+.22*random(), length:f32=.72+.80*random()
    const bow:f32=(random()-.5)*1.24
    const gain:f32=(random()<.5?-1:1)*(.67+.33*random())
    const rx=i32((Mathf.abs(s)*length+1.62*Mathf.abs(c)*width)/dx)+1
    const ry=i32((Mathf.abs(c)*length+1.62*Mathf.abs(s)*width)/dy)+1
    for(let j=max(2,i32(y)-ry);j<=min(ny-2,i32(y)+ry);j++){
      for(let i=max(2,i32(x)-rx);i<=min(nx-2,i32(x)+rx);i++){
        const u=(f32(i)-x)*dx, v=(f32(j)-y)*dy
        const a=(v*c-u*s)/length, b=(u*c+v*s)/width+bow*a*a
        const w:f32=1-a*a-b*b
        if(w<=0)continue
        const k=4*(j*stride+i)+family
        unchecked(modes[k]+=gain*w*w*w*(w-8*b*b))
      }
    }
  }
  return modes
}

// Squared chord deficit is about twice the compressive strain. A taut
// chord cannot buckle. A 1.25% shortening excites half of this mode.
@inline
function buckle(deficit:f32):f32 {
  const d=Mathf.max(0,deficit)
  return d*d/(d*d+.025*.025)
}

// Evaluate the metric of the relaxed drape over 52–59 mm. Project it on
// warp, weft and both biases before subdivision and final yarn projection.
// Both display grids thus respond to exactly the same material strains.
export function wrinkles(ptr:usize):void {
  const tmp=changetype<usize>(scratch), row=usize(stride*12)
  memory.copy(tmp,ptr,scratch.length*4)
  for(let j=2;j<=ny-2;j++)for(let i=2;i<=nx-2;i++){
    const k=j*stride+i, p=tmp+usize(k)*12
    let warp:f32=1, weft:f32=1, shear:f32=0
    for(let d:usize=0;d<12;d+=4){
      const u=(load<f32>(p+d+24)-load<f32>(p+d-24))/(4*dx)
      const v=(load<f32>(p+d+2*row)-load<f32>(p+d-2*row))/(4*dy)
      warp-=u*u; weft-=v*v; shear+=u*v
    }
    const bias:f32=.5*(warp+weft)
    const shape=unchecked(modes[4*k])*buckle(warp)+unchecked(modes[4*k+2])*buckle(weft)
      +unchecked(modes[4*k+1])*buckle(bias-shear)+unchecked(modes[4*k+3])*buckle(bias+shear)
    // Keep the roll clear, easing off at free edges, tight bends and
    // where several wrinkle packets would otherwise pile up.
    const edge:f32=f32(min(3,min(min(i,nx-i),min(j,ny-j))-1))/3
    const height:f32=.026*shape*edge/(1+42*(warp*warp+weft*weft+2*shear*shear))
    const scale:f32=height/(4*dx*dy*Mathf.sqrt(1+height*height/(.026*.026)))
    const x=load<f32>(p+12)-load<f32>(p-12)
    const y=load<f32>(p+16)-load<f32>(p-8)
    const z=load<f32>(p+20)-load<f32>(p-4)
    const h=load<f32>(p+row)-load<f32>(p-row)
    const l=load<f32>(p+row+4)-load<f32>(p-row+4)
    const m=load<f32>(p+row+8)-load<f32>(p-row+8)
    const q=ptr+usize(k)*12
    store<f32>(q,load<f32>(p)+scale*(y*m-z*l))
    store<f32>(q+4,load<f32>(p+4)+scale*(z*h-x*m))
    store<f32>(q+8,load<f32>(p+8)+scale*(x*l-y*h))
  }
}
