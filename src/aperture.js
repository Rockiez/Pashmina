import {
  ClampToEdgeWrapping, DataTexture, LinearFilter, RGFormat, Vector3, Vector4
} from 'three/webgpu'
import { dot, modelWorldMatrix, positionLocal, texture, uniform, vec2, vec3, vec4 } from 'three/tsl'

import { windowSpectrum } from './optics/atelier.js'

// A high, warm window behind the cloth. The nap, yarns and free ends
// all receive the same spectrum and see the same moving occluders.
export const skylightRGB=()=>vec3(1.653,1.209,.873)
import { sun } from './studio.js'
export { sun }
const side=new Vector3(sun.y,-sun.x,0).normalize()
const along=side.clone().cross(sun).normalize()
export const asNode=v=>vec3(v.x,v.y,v.z)
export const studioPosition=()=>modelWorldMatrix.mul(vec4(positionLocal,0)).xyz
export const lightUV=p=>vec2(dot(p,asNode(side)),dot(p,asNode(along))).mul(.1).add(.5)

// The long axis of the opening follows the lifted selvedge. A hot centre
// falls off into a soft penumbra. Bake the curvature and the soft
// central flag together so the entire volume can share one texture.
export function aperture(x,y){
  const d=y-.31*x-.102+.055*x*x
  const core=Math.exp(-14.55*d*d-.085*x**4)
  const skirt=Math.exp(-1.62*d*d-.19*x*x)
  return (.62*core+.38*skirt)*(1-.32*Math.exp(-2.02*(x+.26)**2))
}

// The camera rig rotates the cloth differently in each shot. Frame the
// rear opening in the same space. XY offsets, shear and inverse width
// interpolate with the rig. None of them depend on a frame or a clock.
export function lightFrame({portrait=0,flight=0,detail=0,near=1,study=0}={},frame=new Vector4()){
  flight*=1-study
  detail+=(1-detail)*study
  const hero=1-flight-detail
  const x=(-3.41+.54*portrait)*hero-.11*flight-.61*detail
  const y=(.323+.913*portrait)*hero+1.78*flight+.48*detail
  const far=1-near
  // The inverse camera rotation carries the lifted fold along an arc.
  // A straight interpolation misses it halfway back to the full view.
  const arc=4*near*far*hero
  return frame.set(x*near+(-1.6+.6*hero)*far+.69*arc,
    y*near+(.91+1.89*hero)*far-.61*arc,
    -.475*portrait*hero*near+.62*arc,1-.48*flight-.56*detail-.09*arc)
}

// The soft window and the shaft travel on the same rays. In the plane
// normal to the light the latter is narrow across and tall along the slit.
// Its lateral offset picks out a gap that opens and closes as the hem rolls.
export function shaftFrame({portrait=0,flight=0,detail=0,near=1,study=0}={},frame=new Vector4()){
  flight*=1-study
  detail+=(1-detail)*study
  const hero=1-flight-detail
  // Against the pale wall in a tall crop, a narrower shaft keeps
  // the dark side of the beam inside the frame during the rise.
  const upright=portrait*hero*near
  return frame.set(
    .75+near*(.07-.64*flight-.49*detail)-.32*upright,
    -.70+near*(.55+.16*portrait-.21*flight)+.02*upright,
    1-.31*portrait*hero-.21*(1-near)+.44*upright,1-.30*flight-.40*detail)
}

export function shaft(x,y){
  const d=x-.042*y
  const field=Math.exp(-.916*y*y)
  const core=.73*Math.exp(-8.91*d*d)+.27*Math.exp(-1.47*d*d)
  const feather=1-.36*Math.exp(-96*(d+.23)**2)-.21*Math.exp(-103*(d-.13)**2)
  return field*core*feather
}

// The slit is tall and partly shaded by an off-centre flag. A little
// glaze catches the penumbra on its far side. Project onto both the air
// and fabric in light space so no coloured spot follows the lens.
export function flaggedSlit(x,y){
  const edge=(a,b,q)=>{
    const s=Math.min(1,Math.max(0,(q-a)/(b-a)))
    return s*s*(3-2*s)
  }
  const u=x-.117*y
  const v=y+.16*x
  const width=edge(-.62,-.06,u)*(1-edge(.055,.61,u))
  const ends=edge(-1.93,-.48,v)*(1-edge(.52,1.78,v))
  const main=width*ends
  const shade=edge(-.145,-.055,u+.16*v)*(1-edge(-.04,.074,u+.16*v))
  return .585*main*(1-.324*shade)+.415*shaft(x,y)
}

export function apertureMap(size=512,atelier=false) {
  const data=new Uint8Array(size*size*2)
  for(let i=0;i<size*size;i++){
    const x=((i%size+.5)/size-.5)*10,y=((Math.floor(i/size)+.5)/size-.5)*10
    data[2*i]=Math.round(255*aperture(x,y))
    data[2*i+1]=Math.round(255*(atelier?flaggedSlit(x,y):shaft(x,y)))
  }
  const map=new DataTexture(data,size,size,RGFormat)
  map.name='Skylight · diffuse and direct'
  map.wrapS=map.wrapT=ClampToEdgeWrapping
  map.minFilter=map.magFilter=LinearFilter
  map.needsUpdate=true
  return map
}
export function rearAperture(atelier=false,image){
  const build=()=>apertureMap(512,atelier)
  const map=image?image('aperture',build,atelier):build()
  const frame=uniform(lightFrame()),slot=uniform(shaftFrame())
  const profile=p=>{
    const uv=lightUV(p)
    const q=uv.sub(.5).sub(frame.xy.mul(.1))
    const stop=vec2(q.x,q.y.sub(q.x.mul(frame.z)).mul(frame.w))
    const beam=stop.sub(slot.xy.mul(.1)).mul(slot.zw)
    const diffuse=texture(map,stop.add(.5)).level(0).r
    const direct=texture(map,beam.add(.5)).level(0).g
    // Diffuse skylight is spread over a hemisphere. The collimated
    // component has a much stronger phase response towards the camera.
    const spill=uv.sub(.5).mul(vec2(3.78,3.1))
    const sky=dot(spill,spill).negate().exp().mul(.083)
    if(atelier)return windowSpectrum(diffuse,direct,sky)
    return {
      // The strip subtends only a narrow range of incoming directions.
      // Rays close to the camera axis can see diffuse glazing, never a
      // second copy of the collimated shaft through a blocked fold.
      incident:direct.mul(.51).add(diffuse.mul(.98)).add(sky),
      glazing:diffuse.mul(.71).add(sky),
      forward:direct.mul(1.07).add(diffuse.mul(.35)).add(sky),
      scatter:direct.mul(.97).add(diffuse.mul(.11)).add(sky.mul(.46))
    }
  }
  function at(p,air=false){
    const light=profile(p)
    return air ? light.scatter : light.incident
  }
  function update(lens){
    lightFrame(lens,frame.value)
    shaftFrame(lens,slot.value)
  }
  return {at,profile,update,dispose:()=>map.dispose()}
}
