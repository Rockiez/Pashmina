// Four independent strings of yarn share one SIMD register. Keep the
// forward and reverse tridiagonal sweeps in precisely their scalar order.
// Repeat the final column in the unused lanes of a short group.
const scratch=new StaticArray<v128>(257*5)

@inline
export function gather(p:usize,a:usize,b:usize,c:usize):v128 {
  const x=v128.load32_splat(p)
  const y=v128.load32_lane(p+a,x,1)
  const z=v128.load32_lane(p+b,y,2)
  return v128.load32_lane(p+c,z,3)
}

@inline
export function scatter(p:usize,a:usize,b:usize,c:usize,x:v128):void {
  v128.store32_lane(p,x,0)
  v128.store32_lane(p+a,x,1)
  v128.store32_lane(p+b,x,2)
  v128.store32_lane(p+c,x,3)
}

@inline
function add(a:v128,b:v128):v128{return f32x4.add(a,b)}
@inline
function sub(a:v128,b:v128):v128{return f32x4.sub(a,b)}
@inline
function mul(a:v128,b:v128):v128{return f32x4.mul(a,b)}
@inline
export function dot(a:v128,b:v128,c:v128,x:v128,y:v128,z:v128):v128 {
  return add(add(mul(a,x),mul(b,y)),mul(c,z))
}

export function tensions(first:usize,count:i32,spacing:usize,n:i32,step:usize,rest:f32):void {
  const zero=f32x4.splat(0),one=f32x4.splat(1),size=f32x4.splat(rest)
  for(let line=0;line<count;line+=4){
    const last=count-1-line
    const a=usize(min(last,1))*spacing,b=usize(min(last,2))*spacing,c=usize(min(last,3))*spacing
    let p=first+usize(line)*spacing,q=changetype<usize>(scratch)
    let ux=zero,uy=zero,uz=zero,coef=zero,rhs=zero
    let px=gather(p,a,b,c),py=gather(p+4,a,b,c),pz=gather(p+8,a,b,c)
    for(let i=0;i<n;i++){
      p+=step
      const bx=gather(p,a,b,c),by=gather(p+4,a,b,c),bz=gather(p+8,a,b,c)
      const x=sub(bx,px),y=sub(by,py),z=sub(bz,pz)
      const len=f32x4.sqrt(add(dot(x,y,z,x,y,z),f32x4.splat(1.e-15)))
      const inv=f32x4.div(one,len)
      const cross=mul(dot(x,y,z,ux,uy,uz),inv)
      coef=f32x4.div(one,sub(f32x4.splat(2.019),mul(mul(cross,cross),coef)))
      rhs=mul(add(sub(size,len),mul(cross,rhs)),coef)
      ux=mul(x,inv);uy=mul(y,inv);uz=mul(z,inv)
      v128.store(q,mul(cross,coef))
      v128.store(q+16,rhs)
      v128.store(q+32,ux)
      v128.store(q+48,uy)
      v128.store(q+64,uz)
      px=bx;py=by;pz=bz
      q+=80
    }
    let next=zero
    for(let i=n;i>0;i--){
      q-=80
      const lambda=add(v128.load(q+16),next)
      next=mul(v128.load(q),lambda)
      const factor=mul(f32x4.splat(.96),lambda)
      const x=mul(factor,v128.load(q+32)),y=mul(factor,v128.load(q+48)),z=mul(factor,v128.load(q+64))
      scatter(p,a,b,c,add(px,x))
      scatter(p+4,a,b,c,add(py,y))
      scatter(p+8,a,b,c,add(pz,z))
      p-=step
      px=sub(gather(p,a,b,c),x)
      py=sub(gather(p+4,a,b,c),y)
      pz=sub(gather(p+8,a,b,c),z)
    }
    scatter(p,a,b,c,px)
    scatter(p+4,a,b,c,py)
    scatter(p+8,a,b,c,pz)
  }
}

// Spread a column's residual width deficit along its own tangents.
// Keep the two previous (unmodified) points when writing the output.
export function widths(first:usize,nx:i32,n:i32,row:usize,width:f32):void {
  for(let line=0;line<=nx;line+=4){
    const last=nx-line
    const a=usize(min(last,1))*12,b=usize(min(last,2))*12,c=usize(min(last,3))*12
    const start=first+usize(line)*12
    let sum=f32x4.splat(0),p=start
    let px=gather(p,a,b,c),py=gather(p+4,a,b,c),pz=gather(p+8,a,b,c)
    for(let i=0;i<n;i++){
      p+=row
      const bx=gather(p,a,b,c),by=gather(p+4,a,b,c),bz=gather(p+8,a,b,c)
      const x=sub(bx,px),y=sub(by,py),z=sub(bz,pz)
      sum=add(sum,f32x4.sqrt(dot(x,y,z,x,y,z)))
      px=bx;py=by;pz=bz
    }
    const step=f32x4.div(sub(f32x4.splat(width),sum),f32x4.splat(f32(n)))
    p=start
    px=gather(p,a,b,c);py=gather(p+4,a,b,c);pz=gather(p+8,a,b,c)
    let ax=px,ay=py,az=pz
    for(let i=0;i<=n;i++){
      const dest=i==n?p:p+row
      const bx=gather(dest,a,b,c),by=gather(dest+4,a,b,c),bz=gather(dest+8,a,b,c)
      const scale=mul(mul(step,f32x4.splat(f32(i)-f32(n)*.5)),f32x4.splat(f32(n)))
      const r=f32x4.div(scale,f32x4.splat(width*(i==0||i==n?1:2)))
      scatter(p,a,b,c,add(px,mul(r,sub(bx,ax))))
      scatter(p+4,a,b,c,add(py,mul(r,sub(by,ay))))
      scatter(p+8,a,b,c,add(pz,mul(r,sub(bz,az))))
      ax=px;ay=py;az=pz
      px=bx;py=by;pz=bz
      p+=row
    }
  }
}
