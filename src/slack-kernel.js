import { LENGTH, WIDTH, MM } from '../materials/cashmere/dimensions.js'
import { slackWasm } from './slack-wasm.js'

let compiled

// Each axis entry stores two byte offsets and the double-precision scale
// of its 19 mm neighbourhood, including one-sided spans at the boundary.
function prepare(buffer,ptr,n,total,stride){
  const offsets=new Uint32Array(buffer,ptr,4*(n+1))
  const scales=new Float64Array(buffer,ptr,2*(n+1))
  const delta=Math.max(1,Math.round(19*n/(total*MM)))
  for(let i=0;i<=n;i++){
    const a=Math.max(0,i-delta),b=Math.min(n,i+delta)
    offsets[4*i]=a*stride
    offsets[4*i+1]=b*stride
    scales[2*i+1]=n/((b-a)*total)
  }
}

// Only the compiled module is shared. A shell owns its own immutable
// neighbourhoods and scratch buffers for the lifetime of its grid.
export function slackKernel(nx,ny){
  if(!Number.isInteger(nx)||!Number.isInteger(ny)||nx<1||ny<1)return null
  if(new Uint8Array(new Uint32Array([1]).buffer)[0]!==1)return null
  const count=(nx+1)*(ny+1)
  const size=16*(count+nx+ny+2)
  if(size>0x7fffffff)return null
  try{
    compiled??=new WebAssembly.Module(Uint8Array.from(atob(slackWasm),c=>c.charCodeAt(0)))
    const {exports:api}=new WebAssembly.Instance(compiled,{
      env:{abort(){throw Error('Slack kernel aborted')}}
    })
    // Reserve all memory before taking views. Each knot uses 12 bytes for
    // xyz and four for the channels, so the following axis tables align.
    const src=api.__new(size,1),dst=src+12*count
    const cols=dst+4*count,rows=cols+16*(nx+1)
    const {buffer}=api.memory
    const input=new Float32Array(buffer,src,3*count)
    const output=new Uint8Array(buffer,dst,4*count)
    prepare(buffer,cols,nx,LENGTH,12)
    prepare(buffer,rows,ny,WIDTH,12*(nx+1))
    return (positions,out)=>{
      if(!(positions instanceof Float32Array)||positions.length!==input.length||
         out.length!==output.length)return false
      input.set(positions)
      api.evaluate(src,cols,rows,dst,nx,ny)
      out.set(output)
      return true
    }
  }catch{
    // Unsupported runtime, CSP restrictions or allocation failure.
    return null
  }
}
