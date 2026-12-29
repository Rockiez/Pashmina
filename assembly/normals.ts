@inline
function read(p:usize):f64 {
  return f64(load<f32>(p))
}

// Three adds each face in double precision, then rounds the running sum
// through the Float32 attribute, including between the two shared faces.
@inline
function accumulate(a:usize,row:usize,u:f64,v:f64):void {
  const b=a+row,d=a+12,c=b+12
  store<f32>(a,f32(read(a)+u))
  store<f32>(b,f32(f64(f32(read(b)+u))+v))
  store<f32>(d,f32(f64(f32(read(d)+u))+v))
  store<f32>(c,f32(read(c)+v))
}

export function normals(ptr:usize,out:usize,nx:i32,ny:i32):void {
  const row=usize(nx+1)*12, size=row*usize(ny+1)
  memory.fill(out,0,size)
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    const offset=usize(j)*row+usize(i)*12
    // Reversed PlaneGeometry winding: A,D,B and B,D,C. Both cross
    // products use D as the origin and share the diagonal B-D.
    const a=ptr+offset,b=a+row,c=b+12,d=a+12
    const x=read(d),y=read(d+4),z=read(d+8)
    const ax=read(a)-x,ay=read(a+4)-y,az=read(a+8)-z
    const bx=read(b)-x,by=read(b+4)-y,bz=read(b+8)-z
    const cx=read(c)-x,cy=read(c+4)-y,cz=read(c+8)-z
    const q=out+offset
    accumulate(q,row,by*az-bz*ay,cy*bz-cz*by)
    accumulate(q+4,row,bz*ax-bx*az,cz*bx-cx*bz)
    accumulate(q+8,row,bx*ay-by*ax,cx*by-cy*bx)
  }
  for(let p=out;p<out+size;p+=12){
    const x=read(p),y=read(p+4),z=read(p+8)
    const length=Math.sqrt(x*x+y*y+z*z)
    const inv=length==0 ? 1.0 : 1.0/length
    store<f32>(p,f32(x*inv))
    store<f32>(p+4,f32(y*inv))
    store<f32>(p+8,f32(z*inv))
  }
}
