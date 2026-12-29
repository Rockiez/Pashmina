import { LENGTH, WIDTH } from './dimensions'
import { tensions, gather, scatter, dot } from './tensions'
const work=new StaticArray<f32>(1024*5)

@inline
function diagonal(p:usize,q:usize,d:f32,k:f32):void {
  const x=load<f32>(q)-load<f32>(p), y=load<f32>(q+4)-load<f32>(p+4), z=load<f32>(q+8)-load<f32>(p+8)
  const err=d/Mathf.sqrt(x*x+y*y+z*z+1.e-15)-1
  const s=k*(err+.62*(err-Mathf.max(-.023,Mathf.min(.023,err))))
  store<f32>(p,load<f32>(p)-s*x)
  store<f32>(p+4,load<f32>(p+4)-s*y)
  store<f32>(p+8,load<f32>(p+8)-s*z)
  store<f32>(q,load<f32>(q)+s*x)
  store<f32>(q+4,load<f32>(q+4)+s*y)
  store<f32>(q+8,load<f32>(q+8)+s*z)
}

// Each lane operates on a separate diagonal. In an adjacent row, cell
// (i-2,j+1) can run alongside (i,j). The last shared vertex belongs to
// (i-1,j), already committed. Carry the two new endpoints in registers
// instead of rounding a new approximation of the constraint. Reversing
// both axes preserves the ordering of the odd sweeps.
@inline
function cell(p:usize,row:usize,step:usize,d:f32):void{
  diagonal(p,p+row+step,d,.368)
  diagonal(p+row,p+step,d,.368)
}
@inline
function flip(x:v128):v128{return i32x4.shuffle(x,x,1,0,3,2)}

function crosses(p:usize,nx:i32,ny:i32,row:usize,step:usize,d:f32):void{
  const rest=f32x4.splat(d)
  const b=row-2*step,c=b+row
  let j=0
  for(;j+1<ny;j+=2){
    cell(p,row,step,d)
    cell(p+step,row,step,d)
    let a=p+2*step
    let ax=gather(a,row,b,c),ay=gather(a+4,row,b,c),az=gather(a+8,row,b,c)
    for(let i=2;i<nx;i++){
      const q=a+step
      const bx=flip(gather(q,row,b,c)),by=flip(gather(q+4,row,b,c)),bz=flip(gather(q+8,row,b,c))
      const x=f32x4.sub(bx,ax),y=f32x4.sub(by,ay),z=f32x4.sub(bz,az)
      const length=f32x4.sqrt(f32x4.add(dot(x,y,z,x,y,z),f32x4.splat(1.e-15)))
      const e=f32x4.sub(f32x4.div(rest,length),f32x4.splat(1))
      const clamp=f32x4.pmax(f32x4.splat(-.023),f32x4.pmin(f32x4.splat(.023),e))
      const s=f32x4.mul(f32x4.splat(.368),f32x4.add(e,f32x4.mul(f32x4.splat(.62),f32x4.sub(e,clamp))))
      const dx=f32x4.mul(s,x),dy=f32x4.mul(s,y),dz=f32x4.mul(s,z)
      scatter(a,row,b,c,f32x4.sub(ax,dx))
      scatter(a+4,row,b,c,f32x4.sub(ay,dy))
      scatter(a+8,row,b,c,f32x4.sub(az,dz))
      ax=flip(f32x4.add(bx,dx))
      ay=flip(f32x4.add(by,dy))
      az=flip(f32x4.add(bz,dz))
      a=q
    }
    scatter(a,row,b,c,ax)
    scatter(a+4,row,b,c,ay)
    scatter(a+8,row,b,c,az)
    cell(a+b,row,step,d)
    cell(a+b+step,row,step,d)
    p+=row*2
  }
  if(j<ny)for(let i=0;i<nx;i++)cell(p+usize(i)*step,row,step,d)
}

// On a tight reverse bend, the two corner angles can diverge even when
// both diagonal lengths are close to their rest lengths. Project only the
// excess using the gradient of the dot product of the two edge vectors.
@inline
function angle(a:usize,b:usize,c:usize,limit:f32):void {
  const ax=load<f32>(a),ay=load<f32>(a+4),az=load<f32>(a+8)
  const x=load<f32>(b)-ax,y=load<f32>(b+4)-ay,z=load<f32>(b+8)-az
  const u=load<f32>(c)-ax,v=load<f32>(c+4)-ay,w=load<f32>(c+8)-az
  const dot=x*u+y*v+z*w
  if(Mathf.abs(dot)<=limit)return
  const d:f32=.41*(dot-(dot<0?-limit:limit))/(x*x+y*y+z*z+u*u+v*v+w*w+dot)
  store<f32>(b,ax+x-u*d);store<f32>(b+4,ay+y-v*d);store<f32>(b+8,az+z-w*d)
  store<f32>(c,ax+u-x*d);store<f32>(c+4,ay+v-y*d);store<f32>(c+8,az+w-z*d)
  store<f32>(a,ax+(x+u)*d);store<f32>(a+4,ay+(y+v)*d);store<f32>(a+8,az+(z+w)*d)
}

// A free selvedge can still carry a steep tension gradient after the
// transverse pass. Share the excess between adjacent yarn segments.
@inline
function limitLength(a:usize,b:usize,rest:f32):void{
  const x=load<f32>(b)-load<f32>(a),y=load<f32>(b+4)-load<f32>(a+4),z=load<f32>(b+8)-load<f32>(a+8)
  const len=x*x+y*y+z*z
  if(len>rest*rest*.976 && len<rest*rest*1.024)return
  const ratio=rest/Mathf.sqrt(len)
  const w:f32=.48*(1-Mathf.max(.988*ratio,Mathf.min(1.012*ratio,1)))
  store<f32>(a,load<f32>(a)+x*w);store<f32>(b,load<f32>(b)-x*w)
  store<f32>(a+4,load<f32>(a+4)+y*w);store<f32>(b+4,load<f32>(b+4)-y*w)
  store<f32>(a+8,load<f32>(a+8)+z*w);store<f32>(b+8,load<f32>(b+8)-z*w)
}
export function warp(p:usize,nx:i32,ny:i32):void{
  const dx=f32(LENGTH)/f32(nx),dy=f32(WIDTH)/f32(ny),row=usize(nx+1)*12
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const a=p+usize(j)*row+usize(i)*12
    if(i<nx)limitLength(a,a+12,dx)
    if(j<ny)limitLength(a,a+row,dy)
  }
}

export function align(p:usize,nx:i32,ny:i32):void{
  const step=usize(nx+1)*12
  const limit:f32=.124*f32(LENGTH*WIDTH)/f32(nx*ny)
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++) {
    const a=p+usize(j)*step+usize(i)*12,b=a+step
    angle(a,b,a+12,limit)
    angle(b+12,a+12,b,limit)
  }
}

export function relax(p:usize,nx:i32,ny:i32,loops:i32):void {
  const dx:f32=f32(LENGTH)/f32(nx),dy:f32=f32(WIDTH)/f32(ny)
  const row=usize(nx+1)*12
  const cross=Mathf.sqrt(dx*dx+dy*dy)
  for(let k=0;k<loops;k++){
    if(k%2==0)crosses(p,nx,ny,row,12,cross)
    else crosses(p+usize(ny)*row+usize(nx)*12,nx,ny,-row,-12,cross)
    tensions(p,ny+1,row,nx,12,dx)
    tensions(p,nx+1,12,ny,row,dy)
  }
}

const lines=new StaticArray<f32>(257*65*3)

function sample(src:usize,n:i32,dst:usize,m:i32,stride:usize):void{
  // Natural cubic spline along the yarn. Shared derivatives, including
  // curvature at knots, keep highlights from breaking at the cage vertices.
  const table=changetype<usize>(work)
  let last:f32=0
  for(let i=0;i<=n;i++){
    const s=src+usize(i)*stride,d=table+usize(i)*16
    const inv:f32=1/((i==0||i==n?2.:4.)-last)
    store<f32>(d+12,inv)
    for(let j:usize=0;j<12;j+=4){
      const u=load<f32>(i==0?s+j:s+j-stride)
      const v=load<f32>(i==n?s+j:s+j+stride)
      const k:f32=3*(v-u)-(i==0?0:load<f32>(d+j-16))
      store<f32>(d+j,k*inv)
    }
    last=inv
  }
  for(let i=n-1;i>=0;i--){
    const p=table+usize(i)*16
    for(let j:usize=0;j<12;j+=4){
      store<f32>(p+j,load<f32>(p+j)-load<f32>(p+12)*load<f32>(p+j+16))
    }
  }
  for(let i=0;i<m;i++){
    const t=f32(i*n)/f32(m),k=i32(t),f=t-f32(k)
    const a=src+usize(k)*stride,b=a+stride,h=table+usize(k)*16
    for(let j:usize=0;j<12;j+=4){
      const x=load<f32>(a+j),d=load<f32>(b+j)-x
      const u=load<f32>(h+j),v=load<f32>(h+16+j)
      const s:f32=x+f*(u+f*(3*d-2*u-v+f*(u+v-2*d)))
      store<f32>(dst+j,s)
    }
    dst+=stride
  }
  const end=src+usize(n)*stride
  store<u64>(dst,load<u64>(end))
  store<u32>(dst+8,load<u32>(end+8))
}
export function subdivide(src:usize,x:i32,y:i32,p:usize,nx:i32,ny:i32):void{
  const row=usize(nx+1)*12,tmp=changetype<usize>(lines)
  for(let j=0;j<=y;j++)
    sample(src+usize(j*(x+1))*12,x,tmp+usize(j)*row,nx,12)
  for(let i=0;i<=nx;i++)
    sample(tmp+usize(i)*12,y,p+usize(i)*12,ny,row)
}

export function center(ptr:usize,nx:i32,ny:i32,x:f32,y:f32):void {
  const size=(nx+1)*(ny+1)
  const end=ptr+usize(size)*12
  for(let c:usize=0;c<12;c+=4){
    let mean=0.
    for(let p=ptr+c;p<end;p+=12)mean+=f64(load<f32>(p))
    const u=f32(mean/f64(size))-(c==0?x:c==4?y:0)
    for(let p=ptr+c;p<end;p+=12)store<f32>(p,load<f32>(p)-u)
  }
}
