import { gridIndices } from '../engine/geometry.js'

export async function loadMotion(source){
  const imports={env:{abort(){throw new Error('Wind simulation aborted')}}}
  if(source instanceof WebAssembly.Module)return {module:source,instance:new WebAssembly.Instance(source,imports)}
  const response=await fetch(source)
  if(!response.ok)throw Error('Could not load motion data (HTTP '+response.status+')')
  return WebAssembly.instantiate(await response.arrayBuffer(),imports)
}

export const loomSize = compact => compact ? [144, 72] : [216, 104]

// Rows run bottom up, unlike PlaneGeometry's top-down parametrisation.
// Both the film profile and its portable motion source use this layout.
export function shawlPattern(nx, ny) {
  const uv = new Float32Array((nx+1)*(ny+1)*2)
  for (let j=0; j<=ny; j++) for (let i=0; i<=nx; i++) {
    const k = 2*(j*(nx+1)+i)
    uv[k] = i/nx
    uv[k+1] = j/ny
  }
  return {uv, indices: gridIndices(nx, ny)}
}
