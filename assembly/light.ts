import { LENGTH, WIDTH } from './dimensions'
import { scatter } from './diffusion'
export { yarnDensity } from './diffusion'
// Integrate diffuse exchange with the rest of the shawl. Nearby but
// disconnected folds cannot be seen by a horizon search along a thread.
// Sample these broad shadows on the control grid and interpolate to the hem.
import { cols, rows } from './pattern'

// Broad source visibility varies much more slowly than the local fold
// horizons. Reconstruct the former on a coarser, approximately square grid.
const samplesU=48,samplesV=16,stride=samplesU+1
// Reserve a full final group even at an odd number of samples.
const plane:usize=usize((stride*(samplesV+1)+3)/4)*16
const receivers = new StaticArray<f32>(i32(plane/4)*6)
const exposure = new StaticArray<f32>(i32(plane/4)*4)
const patches = new StaticArray<f32>(cols*rows/4*6)

// The two extended sources stay in the studio as the shawl turns.
// Their axes arrive in the same coordinate system as the yarns.
let kx:f32=0, ky:f32=0, kz:f32=1
let rx:f32=0, ry:f32=0, rz:f32=-1
export function windowAxes(x:f32,y:f32,z:f32,u:f32,v:f32,w:f32):void{
  kx=x;ky=y;kz=z
  rx=u;ry=v;rz=w
}

@inline
export function dot(a:v128,b:v128,c:v128,x:v128,y:v128,z:v128):v128{
  return f32x4.add(f32x4.add(f32x4.mul(a,x),f32x4.mul(b,y)),f32x4.mul(c,z))
}
@inline
function reach(r:v128,k:f32):v128{
  return f32x4.pmax(f32x4.splat(0),f32x4.sub(f32x4.splat(1),f32x4.mul(r,f32x4.splat(k))))
}
@inline
function visibility(occ:v128,density:v128):v128{
  const one=f32x4.splat(1)
  return f32x4.div(one,f32x4.add(one,f32x4.mul(occ,density)))
}
@inline
function cone(cosine:v128):v128{
  const z=f32x4.pmax(f32x4.splat(0),cosine)
  const q=f32x4.mul(z,z)
  return f32x4.mul(f32x4.mul(q,q),q)
}

export function occlusion(positions:usize,normals:usize,nx:i32,ny:i32):void{
  const first=changetype<usize>(patches)
  let last=first
  for(let j=1;j<rows;j+=2){
    for(let i=1;i<cols;i+=2){
      const k=usize(((j*ny+rows/2)/rows*(nx+1)+(i*nx+cols/2)/cols)*12)
      store<u64>(last,load<u64>(positions+k))
      store<f32>(last+8,load<f32>(positions+k+8))
      store<u64>(last+12,load<u64>(normals+k))
      store<f32>(last+20,load<f32>(normals+k+8))
      last+=24
    }
  }
  // Each lane gathers the light for one point. Pack the receivers in
  // planes so all four lanes see the same occluders in the same order.
  const coords=changetype<usize>(receivers)
  for(let j=0;j<=samplesV;j++)for(let i=0;i<=samplesU;i++){
    const k=usize(((j*ny+samplesV/2)/samplesV*(nx+1)+(i*nx+samplesU/2)/samplesU)*12)
    const dst=coords+usize((j*stride+i)*4)
    for(let c:usize=0;c<3;c++){
      store<f32>(dst+c*plane,load<f32>(positions+k+c*4))
      store<f32>(dst+(3+c)*plane,load<f32>(normals+k+c*4))
    }
  }
  const area:f32=4.*f32(LENGTH)*f32(WIDTH)/(Mathf.PI*f32(cols*rows))
  const zero=f32x4.splat(0),one=f32x4.splat(1)
  const keyX=f32x4.splat(kx),keyY=f32x4.splat(ky),keyZ=f32x4.splat(kz)
  const rimX=f32x4.splat(rx),rimY=f32x4.splat(ry),rimZ=f32x4.splat(rz)
  for(let offset:usize=0;offset<plane;offset+=16){
    const p=coords+offset
    const x=v128.load(p),y=v128.load(p+plane),z=v128.load(p+plane*2)
    const a=v128.load(p+plane*3),b=v128.load(p+plane*4),c=v128.load(p+plane*5)
    let front=zero,back=zero,key=zero,rim=zero
    for(let q=first;q<last;q+=24){
      const u=f32x4.sub(v128.load32_splat(q),x)
      const v=f32x4.sub(v128.load32_splat(q+4),y)
      const w=f32x4.sub(v128.load32_splat(q+8),z)
      const r=dot(u,v,w,u,v,w)
      const hit=f32x4.abs(dot(v128.load32_splat(q+12),v128.load32_splat(q+16),v128.load32_splat(q+20),u,v,w))
      // Project the solid angle into the two broad cos^6 window lobes.
      // Saturating the reach replaces divergent per-lane distance tests.
      const denom=f32x4.add(r,f32x4.splat(area))
      const inv=f32x4.div(one,f32x4.sqrt(f32x4.add(r,f32x4.splat(.45*area))))
      const projected=f32x4.mul(f32x4.mul(f32x4.splat(3.5*area),hit),inv)
      const solid=f32x4.div(f32x4.mul(projected,reach(r,.0625)),denom)
      key=f32x4.add(key,f32x4.mul(solid,cone(f32x4.mul(dot(keyX,keyY,keyZ,u,v,w),inv))))
      rim=f32x4.add(rim,f32x4.mul(solid,cone(f32x4.mul(dot(rimX,rimY,rimZ,u,v,w),inv))))
      const local=f32x4.mul(f32x4.mul(hit,dot(a,b,c,u,v,w)),f32x4.splat(area))
      const h=f32x4.div(f32x4.mul(local,reach(r,.25)),f32x4.mul(f32x4.add(r,f32x4.splat(.006)),denom))
      front=f32x4.add(front,f32x4.pmax(zero,h))
      back=f32x4.sub(back,f32x4.pmin(zero,h))
    }
    const dest=changetype<usize>(exposure)+offset
    v128.store(dest,visibility(front,f32x4.splat(.79)))
    v128.store(dest+plane,visibility(back,f32x4.splat(.79)))
    v128.store(dest+2*plane,visibility(key,f32x4.add(f32x4.splat(1.42),key)))
    v128.store(dest+3*plane,visibility(rim,f32x4.add(f32x4.splat(1.42),rim)))
  }
}

@inline
export function exposureAt(s:f32,t:f32,side:usize):f32{
  const x=s*f32(samplesU)/f32(cols),y=t*f32(samplesV)/f32(rows)
  const i=min(samplesU-1,i32(x)),j=min(samplesV-1,i32(y))
  const u=x-f32(i),v=y-f32(j)
  const a=changetype<usize>(exposure)+usize((j*stride+i)*4)+side*plane
  const b=a+stride*4
  const lo=load<f32>(a)*(1-u)+load<f32>(a+4)*u
  const hi=load<f32>(b)*(1-u)+load<f32>(b+4)*u
  return lo*(1-v)+hi*v
}

const flux=new StaticArray<f32>(257*129*2)

// Irradiance gathered on the two faces. Diffusion happens along material
// coordinates, so adjacent folds in the image never exchange through a blur.
@inline
export function illuminate(out:usize,id:i32,u:f32,v:f32,x:f32,y:f32,z:f32):void{
  const key=exposureAt(u,v,2),rim=exposureAt(u,v,3)
  const a=(kx*x+ky*y+kz*z)*key,b=(rx*x+ry*y+rz*z)*rim*.77
  const f=changetype<usize>(flux)+usize(id*8)
  store<f32>(f,Mathf.max(0,a)+Mathf.max(0,b))
  store<f32>(f+4,Mathf.max(0,-a)+Mathf.max(0,-b))
  store<f32>(out+usize(id*16),key)
  store<f32>(out+usize(id*16+4),rim)
}

export function diffuse(out:usize,nx:i32,ny:i32):void{
  const p=changetype<usize>(flux)
  scatter(p,nx,ny)
  const end=p+usize((nx+1)*(ny+1))*8
  for(let q=p;q<end;q+=8,out+=16)store<u64>(out+8,load<u64>(q))
}
