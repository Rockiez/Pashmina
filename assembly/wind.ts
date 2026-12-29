import { cols, rows } from './pattern'
import { dot, occlusion, exposureAt, illuminate, diffuse } from './light'
export { windowAxes, yarnDensity } from './light'
export { shape, shapeWithoutWrinkles } from './drape'
export { normals } from './normals'

// Average the light response across a small area of brushed nap. This is
// evaluated along the yarns, so two overlapping layers never bleed together.
// Preserve the actual edges, silhouettes and the fine fibre normals.
const blurred=new StaticArray<f32>(257*129*3)
function soften(normals:usize,nx:i32,ny:i32,bodyRetention:f32):void{
  const temp=changetype<usize>(blurred)
  const dx=nx>=192?2:1,dy=ny>=90?3:2,stride=nx+1
  for(let pass=0;pass<2;pass++){
    const source=pass==0?normals:temp
    const dest=pass==0?temp:normals
    const n=pass==0?nx:ny,step=pass==0?dx:dy
    const skip=pass==0?12:12*stride
    for(let y=0;y<=ny;y++){
      // Preserve the original filtering at the rolled edges. Over the
      // first 39 mm recover local slopes on the smaller body folds.
      const t=Mathf.min(1,16*f32(min(y,ny-y))/f32(ny))
      const retain:f32=bodyRetention*t*t*(3-2*t)
      for(let x=0;x<=nx;x++){
        const offset=usize(y*stride+x)*12
        const p=source+offset, q=dest+offset
        const k=pass==0?x:y
        const a=p-usize(min(step,k)*skip), b=p+usize(min(step,n-k)*skip)
        const c=p-usize(min(2*step,k)*skip), d=p+usize(min(2*step,n-k)*skip)
        for(let i:usize=0;i<12;i+=4) {
          const l:f32=load<f32>(p+i)*.375+(load<f32>(a+i)+load<f32>(b+i))*.25
            +(load<f32>(c+i)+load<f32>(d+i))*.0625
          store<f32>(q+i,pass==0?l:l*(.66-retain)+load<f32>(q+i)*(.34+retain))
        }
        if(pass!=0){
          const u=load<f32>(q),v=load<f32>(q+4),w=load<f32>(q+8)
          const inv:f32=1/Mathf.sqrt(u*u+v*v+w*w+1.e-12)
          store<f32>(q,u*inv); store<f32>(q+4,v*inv); store<f32>(q+8,w*inv)
        }
      }
    }
  }
}

// Approximate local obscurance on both sides by the horizons of neighbouring
// folds. Sample the material grid, independent of screen resolution.
// Keep an eight-sample guard on each side of each scanline and round
// up to four floats. Only horizontal neighbours that lie on the cloth
// contribute. No clamping to the hem, which would over-darken a curl.
const pitch=(257+2*8+3)&~3, plane:usize=pitch*129*4
const positions=new StaticArray<f32>(i32(plane/4)*3)
const scanline=new StaticArray<f32>(pitch*5)

export function horizons(ptr:usize, normals:usize, out:usize, nx:i32, ny:i32, lighting:usize):void {
  lightSurface(ptr,normals,out,nx,ny,lighting,.24)
}

// Control for the study. Keep the displaced mesh and the same two-pass
// filter kernel. Only restore the older, uniform 34% retention.
export function uniformHorizons(ptr:usize, normals:usize, out:usize, nx:i32, ny:i32, lighting:usize):void {
  lightSurface(ptr,normals,out,nx,ny,lighting,0)
}

function lightSurface(ptr:usize, normals:usize, out:usize, nx:i32, ny:i32, lighting:usize, bodyRetention:f32):void {
  soften(normals,nx,ny,bodyRetention)
  occlusion(ptr,normals,nx,ny)
  const stride=nx+1
  const xyz=changetype<usize>(positions)+8*4
  const line=changetype<usize>(scanline)
  const row:usize=pitch*4
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const p=ptr+usize((j*stride+i)*12)
    const s=xyz+usize((pitch*j+i)*4)
    store<f32>(s,load<f32>(p))
    store<f32>(s+plane,load<f32>(p+4))
    store<f32>(s+plane*2,load<f32>(p+8))
  }
  const zero=f32x4.splat(0),one=f32x4.splat(1)
  const lanes=i32x4(0,1,2,3),limit=i32x4.splat(stride)
  for(let j=0;j<=ny;j++){
    for(let i=0;i<=nx;i++){
      const n=normals+usize((j*stride+i)*12)
      const s=line+usize(i*4)
      store<f32>(s,load<f32>(n))
      store<f32>(s+row,load<f32>(n+4))
      store<f32>(s+row*2,load<f32>(n+8))
    }
    // March four adjacent vertices in lockstep through the same eight
    // directions. Preserve the order of the scalar horizon integration.
    for(let i=0;i<=nx;i+=4){
      const p=xyz+usize((j*pitch+i)*4),s=line+usize(i*4)
      const x=v128.load(p),y=v128.load(p+plane),z=v128.load(p+plane*2)
      const a=v128.load(s),b=v128.load(s+row),c=v128.load(s+row*2)
      let front=zero,back=zero
      for(let d=0;d<8;d++){
        const u=d<3?-1:(d<5?0:1),v=d<3?d-1:(d<5?d*2-7:d-6)
        let hi=zero,lo=zero
        for(let k=2;k<=8;k*=2){
          const yy=j+k*v,xx=i+k*u
          if(yy<0 || yy>ny || xx+3<0 || xx>nx)break
          const q=xyz+usize((yy*pitch+xx)*4)
          const dx=f32x4.sub(v128.load(q),x)
          const dy=f32x4.sub(v128.load(q+plane),y)
          const dz=f32x4.sub(v128.load(q+2*plane),z)
          const r=dot(dx,dy,dz,dx,dy,dz)
          const dist=f32x4.sqrt(f32x4.add(r,f32x4.splat(.00001)))
          const w=f32x4.pmax(zero,f32x4.sub(f32x4.div(one,dist),f32x4.splat(.72)))
          let h=f32x4.mul(dot(dx,dy,dz,a,b,c),w)
          if(xx<0 || xx+3>nx)h=v128.and(h,i32x4.lt_u(i32x4.add(lanes,i32x4.splat(xx)),limit))
          hi=f32x4.pmax(hi,h)
          lo=f32x4.pmin(lo,h)
        }
        front=f32x4.add(front,hi)
        back=f32x4.sub(back,lo)
      }
      v128.store(s+row*3,front)
      v128.store(s+row*4,back)
    }
    for(let i=0;i<=nx;i++){
      const id=j*stride+i,s=line+usize(i*4)
      const front=load<f32>(s+row*3),back=load<f32>(s+row*4)
      const u=f32(i*cols)/f32(nx),v=f32(j*rows)/f32(ny)
      store<f32>(out + usize(id*8),exposureAt(u,v,0)*Mathf.max(.42,1-front*.108))
      store<f32>(out + usize(id*8+4),exposureAt(u,v,1)*Mathf.max(.42,1-back*.108))
      if(lighting!=0)illuminate(lighting,id,u,v,load<f32>(s),load<f32>(s+row),load<f32>(s+row*2))
    }
  }
  if(lighting!=0)diffuse(lighting,nx,ny)
}
