// Main grid only. Keep the operation order of projectedSlack in crease-weights.js.
// Pairwise byte encoding. Position differences and strain still use f64.
@inline
function encodePair(a:f64,b:f64):v128 {
  const x=f64x2.replace_lane(f64x2.splat(a),1,b)
  const z=f64x2.pmax(f64x2.splat(0),x)
  const num=f64x2.mul(f64x2.mul(f64x2.splat(255),z),z)
  const den=f64x2.add(f64x2.mul(z,z),f64x2.splat(0.0125*0.0125))
  const t=f64x2.div(num,den)
  // For 0 <= t <= 255, round(t) = (floor(2t) + 1) >> 1. Doubling is
  // exact, including the predecessor of a half-integer. Adding .5 first
  // could round a value just below the boundary up to the next integer.
  return i32x4.trunc_sat_f64x2_s_zero(f64x2.add(t,t))
}

@inline
function diff(b:usize,a:usize):f64 {
  return f64(load<f32>(b))-f64(load<f32>(a))
}

export function evaluate(src:usize,cols:usize,rows:usize,dst:usize,nx:i32,ny:i32):void {
  const stride=usize((nx+1)*12)
  for(let j=0;j<=ny;j++){
    const cell=rows+usize(j<<4)
    const south=src+load<u32>(cell)
    const north=src+load<u32>(cell+4)
    const v=load<f64>(cell+8)
    const row=src+usize(j)*stride
    for(let i=0;i<=nx;i++){
      const col=cols+usize(i<<4)
      const a=row+load<u32>(col),b=row+load<u32>(col+4)
      const c=south+usize(i*12),d=north+usize(i*12)
      const u=load<f64>(col+8)
      const x=diff(b,a)*u,y=diff(b+4,a+4)*u,z=diff(b+8,a+8)*u
      const r=diff(d,c)*v,s=diff(d+4,c+4)*v,t=diff(d+8,c+8)*v
      const warp=1.0-x*x-y*y-z*z,weft=1.0-r*r-s*s-t*t
      const shear=x*r+y*s+z*t,bias=(warp+weft)*0.5
      const a1=encodePair(warp,weft),a2=encodePair(bias-shear,bias+shear)
      const doubled=i32x4.shuffle(a1,a2,0,1,4,5)
      const bytes=i32x4.shr_u(i32x4.add(doubled,i32x4.splat(1)),1)
      const q=i8x16.shuffle(bytes,bytes,0,4,8,12,0,0,0,0,0,0,0,0,0,0,0,0)
      store<u32>(dst,i32x4.extract_lane(q,0))
      dst+=4
    }
  }
}
