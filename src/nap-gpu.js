import { BufferAttribute, DataTexture, FloatType, RGBAFormat, Vector3 } from 'three/webgpu'
import {
  attribute, dot, Fn, ivec2, mix, positionGeometry, texture, uniform,
  varyingProperty, vec2, vec3, vec4
} from 'three/tsl'
import { atKnot } from './knit-atlas.js'
import { curves, curveAt } from './nap-curve.js'
import { SOURCE_SECONDS } from './timing.js'
import { updraftSpeed } from './wind-profile.js'
import { restLength, bendFibre } from './optics/fuzz-bend.js'
import { airflow, fuzzFlow } from './optics/fuzz-flow.js'
export { airflow }

// Two adjacent texels per supporting cloth vertex: front and back XYZ
// with their respective incident light in A. Keep the exact shell floats.
const rowPairs=128

function bindings(nx,ny,data,wind,curved,fine,shared,fuzzSteps) {
  const {geo,count,base,roots,offsets}=data
  const stride=nx+1, slots=new Int32Array(fine?.count??stride*(ny+1)).fill(-1)
  const corners=new Uint32Array(count*3)
  for(let f=0;f<count;f++){
    const k=5*f,a=roots[k],step=roots[k+1]
    const [i,j,l,s,u,v]=fine?fine.bind(a,step,roots[k+2],roots[k+3]):
      [a,a+step,a+step*stride,step,roots[k+2],roots[k+3]]
    roots[k+1]=s;roots[k+2]=u;roots[k+3]=v
    corners[3*f]=i;corners[3*f+1]=j;corners[3*f+2]=l
    slots[i]=slots[j]=slots[l]=0
  }
  // Gather in row order for coherent reads from the two shell arrays.
  const used=[]
  for(let i=0;i<slots.length;i++)if(slots[i]===0){
    slots[i]=shared?i:used.length
    used.push(i)
  }
  const {joints,bary,flutter}=curved?curves(data,wind,fuzzSteps||9):{
    joints:new BufferAttribute(new Float32Array(count*16),4),
    bary:new BufferAttribute(new Float32Array(count*16),4),
    flutter:wind && new BufferAttribute(new Float32Array(count*8),2)
  }
  for(let f=0;f<count;f++){
    const k=f*5,step=roots[k+1],p=f*3
    const x=slots[corners[p]], y=slots[corners[p+1]], z=slots[corners[p+2]]
    // Seed each free end independently without changing the groom RNG.
    const phase=(Math.imul(f+1,0x9e3779b9)>>>0)*(2*Math.PI/4294967296)
    const end=f*12+9, span=Math.hypot(offsets[end],offsets[end+1],offsets[end+2])
    const compliance=(.56+.53*Math.min(1,span/.010)+.16*Math.sin(phase*13))
      *(f>=base?1.24:1)
    for(let j=0;j<(curved?1:4);j++){
      const i=curved?f:f*4+j
      joints.setXYZW(i,x,y,z,step)
      // Curve instances never used bary.w. Store their exact rest length
      // here without adding another stream or changing the original path.
      const arc=fuzzSteps?restLength(offsets,12*f,fuzzSteps):j/3
      bary.setXYZW(i,roots[k+2],roots[k+3],roots[k+4],arc)
      if(flutter)flutter.setXY(i,phase,compliance)
    }
  }
  if(!curved){
    geo.setAttribute('position',new BufferAttribute(offsets,3))
    geo.setAttribute('napJoints',joints)
    geo.setAttribute('napBary',bary)
    if(flutter)geo.setAttribute('napFlutter',flutter)
  }
  return Uint32Array.from(used)
}

function poseAtlas(mesh,used) {
  const width=rowPairs*2, height=Math.ceil(used.length/rowPairs)
  const data=new Float32Array(width*height*4)
  const atlas=new DataTexture(data,width,height,RGBAFormat,FloatType)
  atlas.name='Cashmere · moving nap anchors'
  const coat=mesh.userData.coat
  const back=coat?3*coat.count:0
  function pack(){
    const {position,horizon,studio}=(coat?.surface??mesh.geometry).attributes
    const skin=coat?.position??position.array, ao=horizon?.array, flux=studio?.array
    for(let slot=0,k=0;slot<used.length;slot++,k+=8){
      const i=used[slot], p=3*i, q=p+back
      data[k]=skin[p]
      data[k+1]=skin[p+1]
      data[k+2]=skin[p+2]
      data[k+4]=skin[q]
      data[k+5]=skin[q+1]
      data[k+6]=skin[q+2]
      if(ao && flux){
        const u=flux[4*i+2], v=flux[4*i+3]
        data[k+3]=ao[2*i]*(.215+.605*u+.209*v)
        data[k+7]=ao[2*i+1]*(.215+.605*v+.209*u)
      } else data[k+3]=data[k+7]=.85
    }
    atlas.needsUpdate=true
  }
  return {atlas,pack}
}


export function deflect(rest,t,lean,clock,root,tangent,across,n,smooth,
  seed=attribute('napFlutter','vec2')) {
  const reach=rest.length(), pressure=lean.length().min(1)
  let drag=lean.mul(.36), lift=pressure.mul(-.65).add(1)
  if(clock){
    const air=airflow(root,clock)
    const speed=air.length(), vn=dot(air,n)
    const load=vn.mul(vn.abs()).div(vn.mul(vn).add(5))
    // The pile shares a broad current. Individual tips turn under a
    // smaller, delayed eddy. A pressed lock is sheltered from the wind.
    const wave=clock.x.mul(19).add(seed.x).sub(root.y.mul(3.4)).sub(t.mul(.48))
    const flutter=wave.sin().add(clock.x.mul(31).sub(seed.x.mul(2)).cos().mul(.42))
    const free=seed.y.mul(pressure.oneMinus()).mul(t)
    const stream=vec2(dot(air,tangent),dot(air,across)).mul(.021).div(speed.mul(.18).add(1))
    const ripple=vec2(wave.cos(),flutter).mul(speed.min(4)).mul(.0075)
    drag=drag.add(stream.add(ripple).mul(free))
    lift=lift.mul(load.mul(rest.z.sign()).mul(.19).add(flutter.mul(.062)).mul(free).add(1))
  }
  // A very shallow end can meet a rising neighbour at a crease. Estimate
  // the change of plane from the averaged normal. Limit the clearance to
  // four fibre diameters and let the brush compress it with the pile.
  const side=rest.z.sign()
  const slope=dot(rest.xy,vec2(dot(smooth,tangent),dot(smooth,across)))
  const clearance=slope.mul(side).mul(-2).sub(rest.z.abs()).clamp(0,.00024)
  const bent=vec3(rest.xy.add(drag.mul(reach).mul(t)),rest.z.add(side.mul(clearance)).mul(lift))
  // A stroke changes the angle, never the reach. The zero root stays
  // exactly at the barycentric attachment, including on the reverse skin.
  return bent.mul(reach.div(bent.length().max(1e-9)))
}

export function bindNap(mesh,nx,ny,groom,trace,options) {
  const wind=options.wind!==false
  const fuzz=options.optics?.fuzz===true
  const curved=options.curves===true||fuzz
  const steps=fuzz?(options.curves===true?(options.optics.fibreSteps===18?18:9):3):0
  const shared=mesh.userData.coat?.gpu
  const used=bindings(nx,ny,groom,wind,curved,mesh.userData.coat?.fine,shared,steps)
  const coverage=curved?varyingProperty('vec2','vNapCoverage'):null
  const {atlas,pack}=shared??poseAtlas(mesh,used)
  const map=texture(atlas)
  const clock=wind ? uniform(new Vector3()) : null
  const surface=varyingProperty('vec4','vNapSurface')
  const direction=fuzz?varyingProperty('vec4','vNapFibre'):null
  const air=mesh.material?.userData?.pileAir
  const flow=wind&&(fuzz||air)?(air?.flow??fuzzFlow()):null
  const shell=!!mesh.userData.coat
  const winding=mesh.geometry.index?.array[1]===nx+1?-1:1
  const position=Fn(()=>{
    const joints=attribute('napJoints','vec4'), bary=attribute('napBary','vec4')
    const face=bary.z, weight=bary.x.add(bary.y).oneMinus()
    function corner(slot){
      if(shared){
        const front=atKnot(map,slot,0),back=atKnot(map,slot,1),flux=atKnot(map,slot,3)
        const support=mix(front,back,face)
        const own=mix(flux.z,flux.w,face),other=mix(flux.w,flux.z,face)
        const light=support.w.mul(own.mul(.605).add(other.mul(.209)).add(.215))
        return {point:vec4(support.xyz,light),axis:front.xyz.sub(back.xyz)}
      }
      const row=slot.div(rowPairs).floor()
      const at=ivec2(slot.sub(row.mul(rowPairs)).mul(2),row)
      const front=map.load(at), back=map.load(at.add(ivec2(1,0)))
      return {point:mix(front,back,face),axis:front.xyz.sub(back.xyz)}
    }
    const a=corner(joints.x), b=corner(joints.y), c=corner(joints.z)
    const blend=(a,b,c)=>a.mul(weight).add(b.mul(bary.x)).add(c.mul(bary.y))
    const anchor=blend(a.point,b.point,c.point)
    const edge=b.point.xyz.sub(a.point.xyz).mul(joints.w)
    const side=c.point.xyz.sub(a.point.xyz).mul(joints.w)
    // Orient the physical strand on its triangle, so a shallow hair
    // cannot start inside the cloth. Shade with the smooth shell normal.
    const n=edge.cross(side).normalize().mul(winding)
    const smooth=shell ? blend(a.axis,b.axis,c.axis).normalize() : n
    surface.assign(vec4(smooth,anchor.w))
    const tangent=edge.normalize(), across=n.cross(tangent)
    const stroke=trace && texture(trace.texture,attribute('napUV','vec2')).level(0)
    const lean=stroke ? mix(stroke.rg,stroke.ba,face) : vec2(0)
    const curve=curved?curveAt(positionGeometry,coverage):{rest:positionGeometry,t:bary.w}
    const local=fuzz?bendFibre({curve,steps,span:bary.w,smooth,direction,w:positionGeometry,
      lean,clock,flow,root:anchor.xyz,coord:attribute('napUV','vec2'),tangent,across,normal:n,
      seed:wind?attribute('napFlutter','vec2'):null,airflow,air,
      short:air?attribute('napC','vec4').w.lessThan(0).select(1,0):null}):
      deflect(curve.rest,curve.t,lean,clock,anchor.xyz,tangent,across,n,smooth)
    return anchor.xyz.add(tangent.mul(local.x)).add(across.mul(local.y)).add(n.mul(local.z))
  })()
  // In the isolated view only the air clock runs. When the cloth resumes,
  // match the pressure envelope quickly but let the fine vortices catch up
  // over the shortest arc. A cubic correction bounded to 3/4 of the
  // normal phase velocity can never make the tips run backwards.
  let handoff
  function recouple(clothTime,airTime,shortOnly=false){
    const delta=airTime-clothTime
    const offset=delta-SOURCE_SECONDS*Math.round(delta/SOURCE_SECONDS)
    handoff={offset,shortOnly,last:clothTime,age:0,duration:Math.max(.5,2*Math.abs(offset))}
  }
  const ease=x=>x*x*(3-2*x)
  const lag=t=>((t%SOURCE_SECONDS)+SOURCE_SECONDS)%SOURCE_SECONDS-.08
  const slope=t=>(updraftSpeed(t+.08)-updraftSpeed(t-.08))/.16
  function breeze(time){
    if(!clock)return
    const t=lag(time)
    let phase=t,speed=updraftSpeed(t),gradient=slope(t)
    // Long fibres held on the cloth clock must resume directly from
    // the held pose. Only drifting hairs need a phase correction.
    const shortOnly=handoff?.shortOnly
    if(shortOnly)clock.value.set(phase*2*Math.PI/SOURCE_SECONDS,speed,gradient)
    if(handoff){
      const h=handoff
      h.age+=time>=h.last?time-h.last:time+SOURCE_SECONDS-h.last
      h.last=time
      if(h.age>=h.duration)handoff=undefined
      else{
        phase=lag(time+h.offset*(1-ease(h.age/h.duration)))
        if(h.age<.36){
          const carry=1-ease(h.age/.36)
          speed+=(updraftSpeed(phase)-speed)*carry
          gradient+=(slope(phase)-gradient)*carry
        }
      }
    }
    const angle=phase*2*Math.PI/SOURCE_SECONDS
    if(!shortOnly)clock.value.set(angle,speed,gradient)
    air?.clock.value.set(angle,speed,gradient,1)
  }
  // Separate clock for the short-fibre study and comparison plate. The long-hair trajectory
  // and all cues of the frozen surface must remain unchanged.
  function tuftBreeze(time){
    if(!air||!clock)return
    const t=lag(time)
    air.clock.value.set(t*2*Math.PI/SOURCE_SECONDS,updraftSpeed(t),slope(t),1)
  }
  function refresh(time,lens,isolated){
    pack?.()
    breeze(time)
    flow?.advance(time,lens,isolated?0:handoff?ease(Math.min(1,handoff.age/.36)):1)
  }
  return {atlas,surface,position,refresh,breeze,tuftBreeze,recouple,coverage,clock,direction,flow}
}
