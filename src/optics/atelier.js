import { Vector3 } from 'three/webgpu'
import { dot, mix, smoothstep, vec3 } from 'three/tsl'
import { key } from '../studio.js'

// In the plane perpendicular to the existing soft key. The two flags
// stay in the studio as the drape rises. Both the ground yarn and the
// fibres use these coordinates, including the moving geometry at the lip.
const width=new Vector3(key.y,-key.x,0).normalize()
const rise=width.clone().cross(key).normalize()
const vector=v=>vec3(v.x,v.y,v.z)

export function softbox(at){
  const u=dot(at,vector(width)),v=dot(at,vector(rise))
  const edge=u.sub(v.mul(.117))
  const door=smoothstep(-.89,.14,edge).mul(smoothstep(1.05,2.34,edge).oneMinus())
  const wing=smoothstep(-2.69,-.84,v).mul(smoothstep(.21,1.86,v).oneMinus())
  const diffuse=door.mul(wing.mul(.61).add(.39))
  const strip=edge.sub(.83)
  const silk=strip.mul(strip).mul(-.95).exp().mul(wing)
  // A faint open-sky floor remains even beyond the black flag.
  return vec3(.205,.190,.178).add(vec3(.475,.428,.392).mul(diffuse))
    .add(vec3(.565,.458,.358).mul(silk))
}

// Indirect return from the linen above and the warm wooden surface below.
// The negative fill on the camera side reduces frontal spill, not the sky
// entering through a hole. Occlusion is applied in the fabric transport.
export function atelierLight(at,n){
  const height=smoothstep(-1.8,1.43,at.y)
  const falloff=smoothstep(-1.04,1.79,at.z).mul(-.54).add(1)
  const overhead=n.y.mul(.5).add(.5).saturate()
  const ceiling=vec3(.075,.08,.102).mul(height.mul(.46).add(.54))
  const wood=vec3(.327,.189,.091).mul(height.mul(-.63).add(1))
  const ambient=mix(wood,ceiling,overhead).mul(falloff)
  return {cool:softbox(at),sky:vec3(1),n,ambient}
}

// All source values are in linear RGB. Diffuse glass and sunlight travel
// through the existing light-space first and second depth peels. Only the
// extended source contributes to a nearly straight, camera-facing gap.
export function windowSpectrum(diffuse,direct,sky){
  const veil=vec3(1.214,.991,.818).mul(diffuse)
  const sun=vec3(2.81,1.595,.752).mul(direct)
  const field=vec3(.59,.625,.772).mul(sky)
  return {
    incident:veil.add(sun.mul(.685)).add(field),
    glazing:veil.mul(.67).add(field),
    forward:veil.mul(.38).add(sun.mul(1.12)).add(field),
    scatter:sun.mul(.276).add(veil.mul(.073)).add(field.mul(.178))
  }
}

// A fixed, scene-linear print curve. A soft toe gives dark folds shape.
// Keep a smooth shoulder on high-irradiance, backlit fibres. No bloom,
// auto exposure, timed hue ramp, or screen-space highlight mask.
export function printLight(linear){
  const rgb=linear.max(0)
  const y=dot(rgb,vec3(.2126,.7152,.0722))
  const negative=rgb.mul(smoothstep(.007,.263,y).mul(.428).add(.819))
  const shoulder=negative.sub(.432).max(0)
  return negative.min(.432).add(shoulder.div(shoulder.mul(1.82).add(1)))
}
