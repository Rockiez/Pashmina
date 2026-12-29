import { BufferAttribute } from 'three/webgpu'
import { LENGTH, WIDTH, MM } from '../materials/cashmere/dimensions.js'
import { slackKernel } from './slack-kernel.js'

// Estimate slack over a physical span. Measuring single links after the
// final length constraint would erase almost all of the compression.
// Positive eigenvalues of I - F^T F indicate shortening. Project that
// tensor on the two yarn directions and both biases. Encoding the four
// amplitudes keeps a changing principal axis from flipping a crease.
function response(x){
  if(x<=0)return 0
  return Math.round(255*x*x/(x*x+.0125*.0125))
}

export function projectedSlack(p,nx,ny,out){
  const stride=nx+1
  const rx=Math.max(1,Math.round(19*nx/(LENGTH*MM)))
  const ry=Math.max(1,Math.round(19*ny/(WIDTH*MM)))
  for(let j=0;j<=ny;j++){
    const south=Math.max(0,j-ry),north=Math.min(ny,j+ry)
    const v=ny/((north-south)*WIDTH)
    for(let i=0;i<=nx;i++){
      const left=Math.max(0,i-rx),right=Math.min(nx,i+rx)
      const u=nx/((right-left)*LENGTH)
      const a=3*(j*stride+left),b=3*(j*stride+right)
      const c=3*(south*stride+i),d=3*(north*stride+i)
      const x=(p[b]-p[a])*u,y=(p[b+1]-p[a+1])*u,z=(p[b+2]-p[a+2])*u
      const r=(p[d]-p[c])*v,s=(p[d+1]-p[c+1])*v,t=(p[d+2]-p[c+2])*v
      const warp=1-x*x-y*y-z*z,weft=1-r*r-s*s-t*t
      const shear=x*r+y*s+z*t,bias=(warp+weft)*.5
      const k=(j*stride+i)*4
      out[k]=response(warp)
      out[k+1]=response(weft)
      out[k+2]=response(bias-shear)
      out[k+3]=response(bias+shear)
    }
  }
}

// Reuse each knot's response on the reverse skin. Refined knots are
// interpolated exactly like their contact and illumination attributes.
// The closed section itself has no slack across the binding.
export function attachSlack(shell,geometry,nx,ny,count,fine,mode){
  const bytes=new Uint8Array(shell.attributes.position.count*4)
  const attribute=new BufferAttribute(bytes,4,true)
  shell.setAttribute('slack',attribute)
  const main=bytes.subarray(0,(nx+1)*(ny+1)*4)
  const reference=mode==='js'
  let kernel=reference?null:slackKernel(nx,ny)
  let backend=kernel?'wasm':'js',fallbacks=0
  function update(){
    // Read the current view every time, including after a touch or a buffer swap.
    const positions=geometry.attributes.position.array
    let solved=false
    if(kernel){
      try{solved=kernel(positions,main)}
      catch{kernel=null} // Recompute this frame in JS and retire a trapped instance.
    }
    if(!solved){
      projectedSlack(positions,nx,ny,main)
      if(!reference)fallbacks++
    }
    backend=solved?'wasm':'js'
    fine?.extend(main,bytes,4)
    bytes.copyWithin(count*4,0,count*4)
    attribute.needsUpdate=true
  }
  return Object.defineProperties(update,{
    backend:{get:()=>backend},
    fallbacks:{get:()=>fallbacks}
  })
}
