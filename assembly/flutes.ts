import { LENGTH, WIDTH } from './dimensions'
import {cols,rows} from './pattern'

// Before re-tensioning the yarns, introduce small drifting folds below the
// spacing of the coarse guides. Their amplitude dies away at tight creases.
// A second, diagonal current follows the two free edges with opposite lag.
const nx=cols*2,ny=rows*2
const scratch=new StaticArray<f32>((nx+1)*(ny+1)*3)
export function flutes(ptr:usize,phase:f32,wind:f32):void {
  const tmp=changetype<usize>(scratch), row=usize(nx+1)*12
  const across=f32(WIDTH)/f32(ny), step=f32(LENGTH)/f32(nx)
  const scale:f32=1/(across*step*4)
  for(let i=0;i<=nx;i++){
    const u=(f32(i)-f32(nx)*.5)*step
    const drift:f32=1.31*Mathf.sin(.83*u-2*phase+.54)
    const gust:f32=.58+.35*Mathf.sin(1.31*u+3*phase-1.2)
    const bias:f32=1.65*Mathf.cos(1.46*u-3*phase)
    for(let j=0;j<=ny;j++){
      const v=(f32(j)-f32(ny)*.5)*across
      const p=ptr+usize(i)*12+usize(j)*row
      const l=i==0?p:p-12,r=i<nx?p+12:p
      const a=j==0?p:p-row,b=j<ny?p+row:p
      const x=load<f32>(r)-load<f32>(l),y=load<f32>(r+4)-load<f32>(l+4),z=load<f32>(r+8)-load<f32>(l+8)
      const h=load<f32>(b)-load<f32>(a),k=load<f32>(b+4)-load<f32>(a+4),m=load<f32>(b+8)-load<f32>(a+8)
      let turn:f32=0
      for(let d:usize=0;d<12;d+=4){
        const mid=load<f32>(p+d)
        const s:f32=i>0&&i<nx?(load<f32>(r+d)+load<f32>(l+d)-2*mid)/step:0
        const t:f32=j>0&&j<ny?(load<f32>(a+d)+load<f32>(b+d)-2*mid)/across:0
        turn+=s*s+t*t
      }
      const f:f32=13.24*v+.86*u+drift+1.46*Mathf.sin(2.71*v+.61*u-2*phase)
      const tuck:f32=.52+.48*Mathf.sin(4.75*v-.68*u+phase+bias)
      const wave:f32=.0122*gust*(.43+.57*tuck)*Mathf.sin(f+3*phase)
        +.0064*tuck*Mathf.cos(19.33*v-2.65*u+bias-4*phase)
        +.0047*(.24+.55*v*v)*Mathf.sin(8.49*u+4.2*v+5*phase+drift)
      const offset:f32=wave*.68*(.5+.5*wind)*scale*(i==0||i==nx?2:1)*(j==0||j==ny?2:1)/(1+58*turn)
      const q=tmp+(p-ptr)
      store<f32>(q,load<f32>(p)+offset*(y*m-z*k))
      store<f32>(q+4,load<f32>(p+4)+offset*(z*h-x*m))
      store<f32>(q+8,load<f32>(p+8)+offset*(x*k-y*h))
    }
  }
  memory.copy(ptr,tmp,scratch.length*4)
}
