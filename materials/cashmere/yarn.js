import { color, dot, float, mix, smoothstep, vec3 } from 'three/tsl'

// Weave and individual flyaways use the same spun colours in linear space.
export function yarnDye(tint,channels,amount){
  const ground = color(0xfbf5e9).mul(tint)
  if (!channels) return { dye:ground,dense:float(0) }
  const ivory = smoothstep(.22,.86,tint.g)
  const madder = smoothstep(.04,.28,tint.r.sub(tint.b))
  const blossom = mix(mix(color(0xba8067),color(0xe0a47e),madder),color(0xa95f4e),ivory)
  const stem = mix(mix(color(0x9baba6),color(0x723633),madder),color(0x546159),ivory)
  const gold = mix(color(0xd4b686),color(0xb28754),ivory)
  const mask = channels.mul(amount)
  const dense = dot(mask,vec3(1)).saturate()
  const dye = ground.mul(dense.oneMinus()).add(blossom.mul(mask.r)).add(stem.mul(mask.g)).add(gold.mul(mask.b))
  return { dye, dense, mask }
}
