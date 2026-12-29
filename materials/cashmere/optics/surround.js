import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, Vector4 } from 'three/webgpu'
import { screenUV, texture, uniform, vec2 } from 'three/tsl'

// Fixed sweep behind the moving subject. Its RGB stores low-frequency
// reflected radiance. The key and off-camera return have different flags.
// No image plate or lighting texture is composited on the textile.
const width=512,height=384,span=28,wallZ=-5.4
const clamp=v=>Math.min(1,Math.max(0,v))
function edge(a,b,v){
  const s=clamp((v-a)/(b-a))
  return s*s*(3-2*s)
}
const pool=v=>Math.exp(-v*v)

export function wallLight(x,y){
  // The feathered edge of a large negative fill and a second return
  // low on the cove. A deeper recess separates the raised lip.
  const tilt=x-.344*y
  const plaster=1-edge(-5.97,-1.32,tilt)
  const corner=pool((x+4.23-.15*y)/3.4)*pool((y+.26)/3.63)
  const edgeLight=pool((x-.84*y+4.74)/1.38)*pool((y-.22)/5.63)
  const bounce=(1-edge(-4.58,.64,y))*(1-edge(-2.82,3.7,x))
  const amber=edge(.86,5.67,tilt)*edge(-2.6,4.43,y)
  return [
    .032+.55*plaster+.089*corner+.291*edgeLight+.222*bounce+.139*amber,
    .023+.475*plaster+.069*corner+.211*edgeLight+.148*bounce+.070*amber,
    .022+.408*plaster+.061*corner+.14*edgeLight+.098*bounce+.036*amber
  ]
}

// A quiet base for the light returned from the reflector. Keep just
// the broad plaster, the deep wooden recess and a small floor return.
// There is no painted-in diagonal source in this version of the wall.
export function coveLight(x,y){
  const plaster=1-edge(-6.48,-.87,x-.235*y+.029*y*y)
  const corner=pool((x+4.33)/4.26)*pool((y-.74)/3.68)
  const bounce=(1-edge(-4.65,.53,y))*(1-edge(-2.9,3.74,x))
  const wood=edge(1.05,6.88,x)*edge(-3.13,4.13,y)
  return [
    .021+.466*plaster+.112*corner+.197*bounce+.137*wood,
    .016+.407*plaster+.093*corner+.131*bounce+.067*wood,
    .016+.357*plaster+.077*corner+.084*bounce+.035*wood
  ]
}

function wallMap(sample){
  const data=new Uint16Array(width*height*4)
  for(let j=0;j<height;j++)for(let i=0;i<width;i++){
    const rgb=sample(((i+.5)/width-.5)*span,(j+.5-height/2)*span/width)
    const n=(j*width+i)*4
    for(let k=0;k<3;k++)data[n+k]=DataUtils.toHalfFloat(rgb[k])
    data[n+3]=0x3c00
  }
  const map=new DataTexture(data,width,height,RGBAFormat,HalfFloatType)
  map.minFilter=map.magFilter=LinearFilter
  map.name='Atelier · warm plaster and walnut return'
  map.needsUpdate=true
  return map
}

// The camera translates the cloth inversely in this renderer. Recover
// the eye origin in studio coordinates, just as the volume integration
// does, and intersect the rays with a plane behind the farthest fold.
export function wallProjection(lens,target=new Vector4()){
  const {cloth,camera}=lens
  const distance=camera.position.z-cloth.position.z-wallZ
  const h=distance*2*Math.tan(camera.fov*Math.PI/360)
  return target.set(camera.position.x-cloth.position.x,camera.position.y-cloth.position.y,
    h*camera.aspect,-h)
}

export function studioWall(relay=null){
  const map=wallMap(relay?coveLight:wallLight)
  const plane=uniform(new Vector4())
  const at=screenUV.sub(.5).mul(plane.zw).add(plane.xy)
  const uv=at.div(vec2(span,span*height/width)).add(.5)
  const light=texture(map,uv).level(0).rgb
  const bounce=relay?relay.at(at):null
  return {light,bounce,update:lens=>wallProjection(lens,plane.value),dispose:()=>map.dispose()}
}
