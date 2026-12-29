import { Float32BufferAttribute, InstancedBufferGeometry } from 'three/webgpu'
import {
  Fn, attribute, float, fract, mix, positionGeometry, smoothstep,
  texture, varyingProperty, vec2, vec3, vec4
} from 'three/tsl'
import { LENGTH, WIDTH, MM } from './dimensions.js'
import { attachNap } from './filaments.js'
import { airflow } from './optics/fuzz-flow.js'
import { generator } from './cashmere.js'
import { bendTurn, deflect } from './optics/fuzz-bend.js'

// A returning yarn brings its own short, loose ends round the closed lip.
// Share the visible yarn instances with the crowns. The seed belongs to
// the yarn, independent of its draw slot, the camera and the pose.
export const endsPerTurn=16
export function rimDown(cloth,turns,pitch,span,edgeSample,metric=null){
  const groom=metric??cloth.material.userData.rimNap
  if(!groom)return
  const {trace,motif,clock,optics,flow}=groom
  const shape=new InstancedBufferGeometry()
  const coords=[],indices=[],rnd=generator(5708),segments=12
  for(let i=0;i<endsPerTurn;i++){
    const a=rnd(),b=rnd()
    for(let j=0;j<=segments;j++){
      const k=coords.length/3
      coords.push(j/segments,a,b)
      if(j)indices.push(k-1,k)
    }
  }
  if(metric) {
    for(const [name,attr] of Object.entries(turns)) {
      if(attr.data?.isInstancedInterleavedBuffer)shape.setAttribute(name,attr)
    }
  } else shape.setAttribute('turn',turns)
  shape.setAttribute('position',new Float32BufferAttribute(coords,3))
  shape.setIndex(indices)
  shape.instanceCount=0
  const uv=varyingProperty('vec2','vBrimUV')
  const surface=varyingProperty('vec4','vBrimLight')
  const coverage=varyingProperty('vec2','vBrimCoverage')
  const direction=optics?.fuzz?varyingProperty('vec4','vBrimFibre'):null
  const material=attachNap(cloth,shape,motif,surface,coverage,uv,direction,optics,false,metric)
  // At a grazing angle several dozen translucent ends can share a pixel.
  // Give each a fraction of the available projected area, after clamping
  // a hardware line's subpixel coverage. Fade before the crown leaves LOD.
  const pick=attribute('turn','vec4')
  const steps=metric?.segments??cloth.userData.coat.steps
  material.positionNode=Fn(()=>{
    const t=positionGeometry.x
    const a=positionGeometry.y,b=positionGeometry.z
    // Scramble authored lock seeds with the width and twist of this pick.
    const jit=fract(vec4(a,b,a,b).mul(vec4(1,1,7,13))
      .add(pick.z.mul(vec4(7.97,33.21,19.18,12.79)))
      .add(pick.w.mul(vec4(14.1,-8.3,5.7,-2.9)))).toVar()
    // At a few picks the finishing brush caught several free ends
    // together. Keep the same number of fibres and the same root for
    // every frame. Neighbours have separate lengths and release delays.
    const tuft=fract(vec4(pick.z,pick.w,pick.z,pick.w).mul(vec4(54.7,32.8,23.4,77.1))
      .add(vec4(pick.w,pick.z,pick.w,pick.z).mul(vec4(21.8,91.1,61.3,42.3)))).toVar()
    const together=optics?.pileTips&&cloth.material.userData.tile?.isDataArrayTexture?
      tuft.x.greaterThan(.86).and(a.lessThan(.28)).select(1,0):float(0)
    const bunch=(single,packed)=>mix(single,packed,together)
    const offset=bunch(jit.x.sub(.5).mul(.94),tuft.y.sub(.5).mul(.53).add(jit.x.sub(.5).mul(.31)))
    const u=pick.x.add(offset).mul(metric?pick.y:pitch/LENGTH).saturate()
    const cell=metric?null:u.mul(span),i=metric?null:cell.floor().min(span-1),h=metric?u:cell.sub(i)
    const {topA,topB,backA,backB,outerA,outerB,studio,chart}=edgeSample(i,h)
    const front=mix(topA,topB,h),back=mix(backA,backB,h)
    const arc=bunch(jit.y.mul(.96).add(.02),tuft.w.mul(.32).add(.29).add(jit.y.mul(.10))).mul(steps)
    const arc0=arc.floor(),v=arc.sub(arc0)
    const radians=Math.PI/steps,theta=arc0.mul(radians)
    const ca=theta.cos(),sa=theta.sin()
    const cb=theta.add(radians).cos(),sb=theta.add(radians).sin()
    const side=mix(ca,cb,v),out=mix(sa,sb,v)
    const left=topA.xyz.add(backA.xyz).mul(.5),right=topB.xyz.add(backB.xyz).mul(.5)
    const nearA=topA.xyz.sub(left),nearB=topB.xyz.sub(right)
    const up=mix(nearA,nearB,h),acrossA=outerA.xyz.sub(left),acrossB=outerB.xyz.sub(right)
    const radial=mix(acrossA,acrossB,h)
    const axis=up.mul(side).add(radial.mul(out))
    // Exact piecewise affine interpolation on the same two triangles as
    // shell.js. The perimeter walks from right to left on the far hem.
    const start=mix(left,right,h).add(axis)
    const crossTerm=nearB.sub(nearA).mul(cb.sub(ca)).add(acrossB.sub(acrossA).mul(sb.sub(sa)))
    const corner=metric?h.add(v).sub(1).max(0):mix(h.add(v).sub(1).max(0),h.min(v),pick.y)
    const anchored=start.add(crossTerm.mul(corner.sub(h.mul(v)))).toVar()
    // Air and bending use the same calibrated units for both providers.
    const root=metric?anchored.sub(metric.origin).mul(1000/MM):anchored
    const normal=axis.normalize()
    const along=right.sub(left).normalize(),around=normal.cross(along).normalize()
    const face=side.mul(.5).add(.5)
    const ambient=mix(back.w,front.w,face)
    const light=mix(studio.wz,studio.zw,face)
    surface.assign(vec4(normal,ambient.mul(light.x.mul(.605).add(light.y.mul(.209)).add(.215))))
    const coord=metric?chart.zw.div(vec2(LENGTH*MM,WIDTH*MM)):vec2(u,pick.y)
    uv.assign(coord)
    const comb=trace&&texture(trace.texture,coord).level(0)
    const lean=comb?mix(comb.ba,comb.rg,face):vec2(0)
    const angle=bunch(fract(jit.x.mul(5.73).add(a)).mul(2*Math.PI),
      tuft.z.lessThan(.5).select(0,Math.PI).add(tuft.y.sub(.5).mul(1.18)).add(jit.y.sub(.5).mul(.53)))
    const reach=bunch(jit.z.mul(jit.z).mul(.74).add(.074),
      tuft.z.mul(.43).add(.66).mul(jit.z.mul(.46).add(.64))).div(MM)
    const curl=jit.w.sub(.5).mul(1.17)
    const tangent=vec2(angle.cos(),angle.sin())
    const bend=t.mul(t.oneMinus()).mul(curl)
    const lay=tangent.mul(t).add(vec2(tangent.y.negate(),tangent.x).mul(bend))
    const curlTip=fract(b.mul(7.3).add(pick.z.mul(23.2)))
    const arcAngle=bunch(float(.93).add(curlTip.mul(2.04)),curlTip.mul(1.06).add(1.59))
    const amplitude=bunch(jit.x.mul(.37).add(.17),jit.x.mul(.114).add(.114))
    const lift=t.mul(arcAngle).sin().mul(amplitude)
    const rest=vec3(lay,lift).mul(reach)
    const flutter=vec2(fract(jit.w.mul(9.1).add(b)).mul(2*Math.PI),jit.z.mul(.62).add(.61))
    const axisU=direction?around.cross(normal):along
    const delta=direction?bendTurn({direction,t,angle:arcAngle,amplitude,heading:tangent,curl,
      span:reach,steps:segments,lean,clock,flow,root,coord,tangent:axisU,across:around,normal,
      seed:flutter,airflow,air:cloth.material.userData.pileAir,short:float(1),tuft:together}):deflect(rest,t,lean,clock,root,along,around,normal,normal,flutter)
    const taper=smoothstep(0,.22,t).mul(smoothstep(.36,1,t).oneMinus())
    const shelter=mix(1,.59,smoothstep(.003,.012,mix(outerA.w,outerB.w,h).abs()))
    const weight=taper.mul(bunch(jit.w.mul(.35).add(.15),jit.w.mul(.33).add(.55))).mul(shelter)
    coverage.assign(vec2(weight,bunch(a.mul(-.46).sub(.31),jit.x.mul(-.27).sub(.79))))
    const tip=root.add(axisU.mul(delta.x)).add(around.mul(delta.y)).add(normal.mul(delta.z))
    return metric?tip.mul(MM/1000):tip
  })()
  const down=cloth.children.at(-1)
  down.name='Cashmere · loose ends on the rolled binding'
  down.renderOrder=1
  down.visible=false
  return down
}
