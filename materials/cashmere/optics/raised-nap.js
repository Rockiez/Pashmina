import { DataArrayTexture } from 'three/webgpu'
import { dot, mix, smoothstep, texture, vec2 } from 'three/tsl'
import { surfaceWind,tuftMotion } from './tuft-motion.js'
import { groomField,size as N } from '../spun-data.js'
export { groomField } from '../spun-data.js'

const meanLiftMM=.147

// WebGL 2 has a budget of sixteen sampled textures here. Keep the yarn
// and tuft sheets in independent mip chains behind one sampler. Filtering
// a coarser footprint must never mix yarn colour into the groom.
let template
export function spunWithGroom(tile,prepared){
  const {data,width,height}=tile.image
  if(width!==N||height!==N)throw Error('Unexpected spun texture dimensions')
  template??=prepared??groomField()
  const pixels=new Uint8Array(data.length*2)
  pixels.set(data)
  pixels.set(template.data,data.length)
  const map=new DataArrayTexture(pixels,N,N,2)
  for(const key of ['wrapS','wrapT','anisotropy','minFilter','magFilter','generateMipmaps'])map[key]=tile[key]
  map.name='Spun cashmere · ground yarns and raised nap'
  map.needsUpdate=true
  map.userData.cover=template.cover
  map.userData.lift=template.lift
  tile.dispose()
  return map
}

export function raisedNap({tile,air,coord,at,drift,frame,nv,v,n,k,r,side,compression,lock,pixelMM,stroke}){
  const u=frame.surface.warp,w=frame.surface.weft
  const mean=tile.userData
  const lifted=compression.mul(-.61).add(1).mul(lock.mul(.44).add(1)).clamp(.23,1.26)
  const offset=(dir,c)=>vec2(dot(dir,u),dot(dir,w)).mul(lifted.mul(meanLiftMM).div(c.mul(.78).add(.34)))
  const relative=air?surfaceWind(air,coord):null
  const motion=air?tuftMotion({at,clock:air.clock,relative,u,w,n,pressure:compression}):null
  // Only the unbound tips can peel away from the base. The same relief
  // offset projects onto both incident directions and towards the eye.
  const amount=motion?smoothstep(.046,.28,pixelMM).oneMinus().mul(side.abs().saturate()):null
  const breeze=motion?motion.lean.mul(amount).mul(.081):null
  const raised=motion?motion.rise.mul(amount).mul(.68):null
  const bent=stroke.mul(.16)
  const slip=offset(v,nv).sub(bent),key=offset(k,dot(k,n).abs()).sub(bent),sun=offset(r,dot(r,n).abs()).sub(bent)
  // Integrate short ends and groups of neighbouring locks at four scales.
  // All positions are fixed in material space. Use the
  // original footprint for the raised hit, even across a steep twist.
  function read(mm,stretch,turn,offset,amount,depth,share=0){
    const co=Math.cos(turn),si=Math.sin(turn)
    const rotate=p=>vec2(p.x.mul(co).add(p.y.mul(si)),p.y.mul(co).sub(p.x.mul(si)))
    const uv=p=>rotate(p).div(vec2(mm,mm*stretch))
    const path=at.add(drift.mul(amount))
    const p=uv(path).add(vec2(...offset))
    const top=p.add(uv(slip).mul(depth))
    const sample=q=>texture(tile,q).depth(1).grad(p.dFdx(),p.dFdy())
    const ground=sample(top)
    // Root and elevated lobes use the original, unadvected footprint.
    // Shortest locks have the largest free fraction. Broad patches
    // supply the stable ground and are never shifted.
    const loose=motion&&share>0
    const move=ray=>uv(ray.add(bent).mul(raised).sub(breeze)).mul(depth)
    const tip=loose?sample(top.add(move(slip))):ground
    const a=loose?mix(ground,tip,share):ground
    const mass=ray=>{
      const atLight=p.add(uv(ray).mul(depth))
      const cast=sample(loose?atLight.add(move(ray).mul(share)):atLight)
      return cast.r.sub(mean.cover).mul(.82).add(cast.a.sub(mean.lift).mul(1.19))
    }
    const gx=a.g.sub(.5),gy=a.b.sub(.5).div(stretch)
    return {key:mass(key),sun:mass(sun),cover:a.r.sub(mean.cover),tip:tip.a.sub(mean.lift),
      slope:vec2(gx.mul(co).sub(gy.mul(si)),gy.mul(co).add(gx.mul(si)))}
  }
  // Narrow each group across the comb more than along it. The free
  // fraction of a moving layer is independent of its sampling period.
  const fine=read(33,1.16,-.13,[.11,.74],.53,1,.73)
  const short=read(88,1.70,.17,[.21,.08],1.16,.83,.57)
  const wide=read(156,2.08,-.16,[.63,.39],1.84,.69)
  const tuft=read(272,1.86,.26,[.45,.95],-1.72,.74)
  // As individual ends disappear into a pixel, resolve a whole patch of
  // the same lay. Never scale the coordinates themselves with distance.
  const mid=smoothstep(.021,.21,pixelMM),far=smoothstep(.15,.85,pixelMM)
  function layer(prop){
    const near=fine[prop].mul(1.03).add(short[prop].mul(.46)).add(wide[prop].mul(.09))
    // A smaller transverse span filters sooner. Recover fine wisps in
    // the wider shots without changing the mean coverage or tip lift.
    const center=short[prop].mul(.86).add(wide[prop].mul(.54)).add(fine[prop].mul(.35))
    const broad=wide[prop].mul(1.16).add(tuft[prop].mul(.91)).add(short[prop].mul(.41))
    return mix(mix(near,center,mid),broad,far)
  }
  const cover=layer('cover'),tip=layer('tip')
  const slope=layer('slope')
  // Each gradient is already in the coordinates of its sampled lock.
  // The larger comb direction controls the directional lobe separately.
  const free=lifted.mul(side.abs().saturate())
  return {cover,tip,slope:slope.mul(free),free,key:layer('key'),sun:layer('sun'),mid,far}
}
