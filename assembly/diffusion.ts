import { LENGTH, WIDTH } from './dimensions'

// Only the broad tail of fibre scattering reaches the vertex grid. Its
// nominal RMS spans are 2.4 mm along warp and 1.2 mm along weft at 250 mm
// per scene unit. These are artistic widths, independent of tessellation.
const warp:f32=.0096, weft:f32=.0048
const weights=new StaticArray<f32>(257*129*4)
let columns:i32=0,rows:i32=0

// Factor one implicit diffusion step along a yarn. An edge shared by i,j
// contributes g*(F_i-F_j) to the left side of the equation at i, and its
// negative at j. Omitting edges past the hem conserves light there too.
// In a uniform region the variance is 2*g cells squared. Scale the RMS
// distance inversely with the mean packing over the segment.
function factor(density:usize,id:i32,n:i32,step:i32,span:f32,dst:usize):void{
  let incoming:f32=0
  for(let i=0;i<=n;i++,id+=step,dst+=8){
    let g:f32=0
    if(i<n){
      let rho:f32=1
      if(density!=0){
        const p=density+usize(id*4)
        rho=Mathf.max(.5,.5*(load<f32>(p)+load<f32>(p+usize(step*4))))
      }
      g=.5*span*span/(rho*rho)
    }
    // Eliminate the previous unknown, storing two convex interpolation
    // weights. This form leaves a constant input exactly unchanged.
    const diag:f32=1+incoming
    const back=g/(diag+g)
    store<f32>(dst,incoming/diag)
    store<f32>(dst+4,back)
    incoming=diag*back
  }
}

// One relative density per vertex in material order, or 0 for uniform
// cloth. Keep only the factors so the caller can reuse its input buffer.
export function yarnDensity(ptr:usize,nx:i32,ny:i32):void{
  columns=nx
  rows=ny
  const u=warp*f32(nx)/f32(LENGTH),v=weft*f32(ny)/f32(WIDTH)
  let dst=changetype<usize>(weights)
  for(let j=0;j<=ny;j++,dst+=usize(nx+1)*8)factor(ptr,j*(nx+1),nx,1,u,dst)
  for(let i=0;i<=nx;i++,dst+=usize(ny+1)*8)factor(ptr,i,ny,nx+1,v,dst)
}

// Solve both faces independently with the same tridiagonal factors. Only
// incident flux is transported. Visibility, dye and fibre normals stay local.
function solve(p:usize,n:i32,step:usize,w:usize):void{
  let a=load<f32>(p),b=load<f32>(p+4)
  let dw:usize=8
  for(let pass=0;pass<2;pass++){
    for(let i=0;i<n;i++){
      p+=step
      w+=dw
      const k=load<f32>(w)
      const x=load<f32>(p),y=load<f32>(p+4)
      a=x+k*(a-x)
      b=y+k*(b-y)
      store<f32>(p,a)
      store<f32>(p+4,b)
    }
    step=-step
    dw=-dw
    w+=4
  }
}

export function scatter(flux:usize,nx:i32,ny:i32):void{
  if(nx!=columns || ny!=rows)yarnDensity(0,nx,ny)
  let w=changetype<usize>(weights)
  const stride=usize(nx+1)*8
  for(let j=0;j<=ny;j++,w+=stride)solve(flux+usize(j)*stride,nx,8,w)
  for(let i=0;i<=nx;i++,w+=usize(ny+1)*8)solve(flux+usize(i)*8,ny,stride,w)
}
