import { LENGTH, WIDTH } from './dimensions'
import { cols, rows, frames } from './pattern'
export { cols, rows, frames }
const size:usize=(cols+1)*(rows+1)*3*4

// Optimise the entire closed sequence. Penalise stretching, shearing,
// sharp creases and temporal acceleration, including at the loop seam.
const total=size*frames
const pos=changetype<usize>(new StaticArray<f32>(total/4))
const ref=changetype<usize>(new StaticArray<f32>(total/4))
const prev=changetype<usize>(new StaticArray<f32>(total/4))
const grad=changetype<usize>(new StaticArray<f32>(total/4))
const g=grad-pos

@inline
function accumulate(i:usize,d:f32):void{
  store<f32>(i+g,load<f32>(i+g)+d)
}

@inline
function spring(i:usize,j:usize,target:f32,k:f32):void{
  const x=load<f32>(i)-load<f32>(j)
  const y=load<f32>(i+4)-load<f32>(j+4)
  const z=load<f32>(i+8)-load<f32>(j+8)
  const s:f32=1.-target/Mathf.sqrt(x*x+y*y+z*z+.000000001)
  const d:f32=k<0?-k*Mathf.min(s,0):k*(s+wall*(s-Mathf.max(-.0048,Mathf.min(.0048,s))))
  accumulate(i,x*d);accumulate(j,-x*d)
  accumulate(i+4,y*d);accumulate(j+4,-y*d)
  accumulate(i+8,z*d);accumulate(j+8,-z*d)
}

@inline
function stiffness(a:usize,b:usize,c:usize,k:f32):void {
  for(let j:usize=0;j<12;j+=4){
    const d=(load<f32>(a+j)+load<f32>(c+j)-2*load<f32>(b+j))*k
    accumulate(a+j,d)
    accumulate(b+j,-2*d)
    accumulate(c+j,d)
  }
}

// A compression spring alone can settle on a folded-over solution. Penalise
// excess turning directly using the second difference of each material line.
// The quadratic core stays soft enough to allow travelling flutes.
@inline
function yarn(a:usize,b:usize,c:usize,len:f32,bend:f32,k:f32):void{
  const x=load<f32>(a)+load<f32>(c)-2*load<f32>(b)
  const y=load<f32>(a+4)+load<f32>(c+4)-2*load<f32>(b+4)
  const z=load<f32>(a+8)+load<f32>(c+8)-2*load<f32>(b+8)
  const d=x*x+y*y+z*z
  const limit:f32=len*.422
  const w:f32=d>limit*limit?k*(1.-limit/Mathf.sqrt(d)):0
  stiffness(a,b,c,bend+w)
}

@inline
function chord(i:usize,j:usize,a:bool,b:bool,len:f32):f32 {
  // A curved yarn's arc is longer than a straight segment of the cage.
  // Approximate the arc by its osculating circle at each end.
  let sum:f32=0
  for(let k:usize=0;k<12;k+=4){
    const p=load<f32>(i+k),q=load<f32>(j+k)
    const l:f32=a?load<f32>(2*i-j+k)+q-2*p:0
    const r:f32=b?load<f32>(2*j-i+k)+p-2*q:0
    sum+=l*l+r*r
  }
  return len-Mathf.min(len*.047,sum/(len*48))
}
// At build time JS supplies the air guides. The constraint iterations run in WASM.
export function target():usize { return ref }
export function initialise():usize {
  memory.copy(pos,ref,total)
  memory.copy(prev,pos,total)
  return pos
}

let wall:f32=0
// In the coiled poses the two long selvedges pass close. Keep a gap
// between them as the pressure builds, before the sides can cross.
function separate(p:usize,k:f32):void {
  const edge:usize=(cols+1)*12
  const tail=p+size-edge
  const gap:f32=.193
  for(let a=p;a<p+edge;a+=12){
    const x=load<f32>(a),y=load<f32>(a+4),z=load<f32>(a+8)
    for(let b=tail;b<tail+edge;b+=12) {
      if(Mathf.abs(z-load<f32>(b+8))>gap) continue
      if(Mathf.abs(y-load<f32>(b+4))>gap) continue
      if(Mathf.abs(x-load<f32>(b))>gap) continue
      spring(a,b,gap,-k)
    }
  }
}
export function optimise(steps:i32,warp:f32,shear:f32,bend:f32,inertia:f32,momentum:f32, force:f32):void{
  wall=force
  const dx:f32=f32(LENGTH)/f32(cols),dy:f32=f32(WIDTH)/f32(rows),row=usize(cols+1)*12
  const diag=Mathf.sqrt(dx*dx+dy*dy)
  const curvature:f32=warp*(.42+.067*force)
  const rate:f32=1.28/(1+16*inertia+32*(bend+curvature)+(6.5*warp+6*shear)*(1+force))
  for(let it=0;it<steps;it++){
    for(let i:usize=0;i<total;i+=4){
      const base=load<f32>(pos+i)
      const next=base+momentum*(base-load<f32>(prev+i))
      store<f32>(prev+i,base)
      store<f32>(pos+i,next)
      store<f32>(grad+i,next-load<f32>(ref+i))
    }
    for(let k=0;k<frames;k++){
      let p=pos+usize(k)*size
      separate(p,.26*warp)
      const before=k==0?total-size:-size,after=k==frames-1?size-total:size
      for(let j=0;j<=rows;j++){
        for(let i=0;i<=cols;i++){
          if(i<cols)spring(p,p+12,chord(p,p+12,i>0,i+1<cols,dx),warp)
          if(j<rows)spring(p,p+row,chord(p,p+row,j>0,j+1<rows,dy),warp)
          if(j<rows && i<cols){
            spring(p,p+row+12,chord(p,p+row+12,i>0&&j>0,i+1<cols&&j+1<rows,diag),shear)
            spring(p+12,p+row,chord(p+12,p+row,i+1<cols&&j>0,i>0&&j+1<rows,diag),shear)
          }
          if(i>0 && i<cols){
            yarn(p-12,p,p+12,dx,bend,curvature)
            spring(p-12,p+12,dx*1.937,-.74*warp)
          }
          if(j>0 && j<rows){
            yarn(p-row,p,p+row,dy,bend,curvature)
            spring(p-row,p+row,dy*1.937,-.74*warp)
          }
          stiffness(p+before,p,p+after,inertia)
          p+=12
        }
      }
    }
    for(let i:usize=0;i<total;i+=4)
      store<f32>(pos+i,load<f32>(pos+i)-rate*load<f32>(grad+i))
  }
}
