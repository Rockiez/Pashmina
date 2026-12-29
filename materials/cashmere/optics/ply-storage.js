import { StorageBufferAttribute } from 'three/webgpu'
import { Fn, mix, storage, uint, unpackHalf2x16, uvec2, vec2, vec4 } from 'three/tsl'
import { plyAtlas } from './ply-data.js'

// WebGPU comparison only. Preserve RGBA16F exactly as two packed u32s,
// avoiding a shader-f16 requirement and a silent doubling of bandwidth.
let sampler
function createSampler(){
  const {width,height,data}=plyAtlas()
  const attribute=new StorageBufferAttribute(new Uint32Array(data.buffer),2)
  attribute.name='Pashmina · ply atlas RGBA16F'
  const table=storage(attribute,'uvec2').toReadOnly()
  return Fn(([p])=>{
    // Match opticsBilinear: integer addresses are texel centres. The final
    // row is a legitimate centre, so clamp its +1 neighbour too.
    const i=uvec2(p.floor())
    const next=i.add(uint(1)).min(uvec2(width-1,height-1))
    const read=(x,y)=>{
      const pair=table.element(y.mul(uint(width)).add(x)).toConst()
      return vec4(unpackHalf2x16(pair.x),unpackHalf2x16(pair.y))
    }
    const f=p.fract()
    const row=y=>mix(read(i.x,y),read(next.x,y),f.x)
    return mix(row(i.y),row(next.y),f.y)
  }).setLayout({
    name:'pashminaPlyBilinear',type:'vec4',inputs:[{name:'at',type:'vec2'}]
  })
}

export function plyStorageBilinear(x,y){
  sampler??=createSampler()
  // Preserve one manual bilinear lookup even when only xyz are used by
  // three different dot/cross expressions.
  return sampler(vec2(x,y)).toConst()
}
