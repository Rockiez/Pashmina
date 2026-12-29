import { attribute, dot, float, select, vec2, vec3, vec4 } from 'three/tsl'
import { LENGTH,WIDTH,MM } from '../dimensions.js'
import { tuftMotion } from './tuft-motion.js'
import { weights } from '../../../engine/optics/curve.js'
import { airflow, frequency, longDelay, shortDelay } from './fuzz-flow.js'

// Inextensibility is defined on the actual line segments seen by the
// rasterizer, not the straight reach from root to tip. Each segment is
// a fixed linear combination of the three nonzero Catmull-Rom controls.
function chords(steps){
  return Array.from({length:steps},(_,j)=>{
    const a=weights(j/steps),b=weights((j+1)/steps)
    return b.map((x,i)=>x-a[i])
  })
}
const basis={18:chords(18),9:chords(9),3:chords(3)}
export function restLength(p,offset,steps){
  let length=0
  for(const [a,b,c] of basis[steps]){
    const x=a*p[offset+3]+b*p[offset+6]+c*p[offset+9]
    const y=a*p[offset+4]+b*p[offset+7]+c*p[offset+10]
    const z=a*p[offset+5]+b*p[offset+8]+c*p[offset+11]
    length+=Math.sqrt(x*x+y*y+z*z)
  }
  return length
}

// Exact steady-periodic response of tau * x' + x = sin/cos(omega t)
// for a lock held at this point. The slower moving gust and backing
// velocity use a short convective delay instead of a per-root history.
function filtered(phase,lag,harmonic){
  const a=lag.mul(harmonic*frequency),s=phase.sin(),c=phase.cos()
  return vec2(c.add(a.mul(s)),s.sub(a.mul(c))).div(a.mul(a).add(1))
}

export function fuzzLoad({lean,clock,flow,root,coord,tangent,across,normal,seed,span,side,airflow,air,short,tuft}){
  const pressure=lean.length().min(1)
  let drag=lean.mul(.36),lift=pressure.mul(-.65).add(1)
  if(clock){
    const length=span.mul(MM/2.75).saturate()
    const softness=seed.y.sub(.40).div(1.13).saturate()
    const blend=length.mul(.54).add(softness.mul(.46))
    const lag=blend.mul(longDelay-shortDelay).add(shortDelay)
    const delta=lag.negate().add(.08)
    const phase=clock.x.add(.08*frequency)
    const delayed=vec3(clock.x.add(delta.mul(frequency)),clock.y.add(clock.z.mul(delta)),clock.z)
    const relative=airflow(root,delayed).sub(flow.velocity(coord,blend))
    const transverse=vec2(dot(relative,tangent),dot(relative,across))
    const speed=transverse.length()
    const vn=dot(relative,normal)
    const load=vn.mul(vn.abs()).div(vn.mul(vn).add(5))
    const wave=phase.mul(19).add(seed.x).sub(root.y.mul(3.4)).sub(.48)
    const first=filtered(wave,lag,19),fine=filtered(phase.mul(31).sub(seed.x.mul(2)),lag,31)
    const flutter=first.y.add(fine.x.mul(.42))
    const free=seed.y.mul(pressure.oneMinus())
    const stream=transverse.mul(.023).div(speed.mul(.18).add(1))
    const ripple=vec2(first.x,flutter).mul(speed.min(4)).mul(.009)
    drag=drag.add(stream.add(ripple).mul(free))
    lift=lift.mul(load.mul(side).mul(.17).add(flutter.mul(.062)).mul(free).add(1))
    if(air&&short){
      // The underfur and the rolled lip feel the same eddy as the tuft
      // directly below. Long ends retain their own damped trajectory.
      const at=coord.mul(vec2(LENGTH*MM,WIDTH*MM))
      const wind=airflow(root,air.clock.xyz).sub(flow.velocity(coord,.38))
      const wake=tuftMotion({at,clock:air.clock,relative:wind,u:tangent,w:across,
        n:normal.mul(side),pressure,delay:seed.x.sin().mul(.18)})
      const loose=short.mul(seed.y.clamp(.54,1.08))
      const strength=tuft?tuft.mul(1.85).add(.88):float(.88)
      lift=lift.mul(wake.rise.mul(loose).mul(strength).add(1))
      drag=drag.add(wake.lean.mul(loose).mul(.175))
    }
  }
  return {pressure,drag,lift}
}

// Derivative in knot coordinates. Both adjacent values give the same
// derivative at knots 1 and 2, including the extrapolated endpoints.
function derivative(t){
  const x=t.mul(3),q=x.sub(1),q2=q.mul(q)
  const g=z=>z.mul(z.mul(3).sub(2))
  const u=g(x),v=g(float(3).sub(x))
  const left=vec3(u.oneMinus(),u.mul(.5),0)
  const centre=vec3(q2.mul(4.5).sub(q.mul(5)),q.mul(4).add(.5).sub(q2.mul(4.5)),q2.mul(1.5).sub(q))
  const right=vec3(v.mul(-.5),v.sub(1),v.mul(-.5).add(1))
  return select(x.lessThan(1),left,select(x.lessThan(2),centre,right))
}

export function fibreDirection(direction,pressure,local,tangent,across,normal){
  const world=tangent.mul(local.x).add(across.mul(local.y)).add(normal.mul(local.z))
  direction.assign(vec4(world.div(world.length().max(1e-10)),pressure))
}

export function bendFibre({curve,steps,span,smooth,direction,w,...params}){
  const {a,b,c,t}=curve
  const {tangent,across,normal}=params
  const side=c.z.sign()
  const {drag,lift,pressure}=fuzzLoad({...params,side,span})
  // Preserve the original crease allowance. A non-negative linear rise
  // keeps the whole interpolant on its authored side of the triangle.
  const slope=dot(c.xy,vec2(dot(smooth,tangent),dot(smooth,across)))
  const clearance=slope.mul(side).mul(-2).sub(c.z.abs()).clamp(0,.00024).mul(side)
  const delta=drag.mul(c.length())
  const control=(p,s)=>vec3(p.xy.add(delta.mul(s*s)),p.z.add(clearance.mul(s)).mul(lift)).toVar()
  const A=control(a,1/3),B=control(b,2/3),C=control(c,1)
  const at=(x,y,z)=>A.mul(x).add(B.mul(y)).add(C.mul(z))
  let length=float(0)
  for(const [x,y,z] of basis[steps])length=length.add(at(x,y,z).length())
  const d=derivative(t)
  fibreDirection(direction,pressure,at(d.x,d.y,d.z),tangent,across,normal)
  return at(w.x,w.y,w.z).mul(span.div(length.max(1e-10)))
}

// The returned yarns have a different authoring curve: a parabolic curl
// and a sinusoidal lift. Its chord at the midpoint m has an exact closed
// form. Sum the very same 12 chords, without another geometry attribute.
export function bendTurn({direction,t,angle,amplitude,heading,curl,span,steps,...params}){
  const {tangent,across,normal}=params
  const {drag,lift,pressure}=fuzzLoad({...params,span,side:float(1)})
  const binormal=vec2(heading.y.negate(),heading.x).mul(curl)
  const rise=angle.div(2*steps).sin().mul(2*steps).mul(amplitude)
  let before=float(0),after=float(0)
  for(let i=0;i<steps;i++){
    const m=(i+.5)/steps
    const xy=heading.add(binormal.mul(1-2*m))
    const z=angle.mul(m).cos().mul(rise)
    before=before.add(vec3(xy,z).length())
    after=after.add(vec3(xy.add(drag.mul(2*m)),z.mul(lift)).length())
  }
  const theta=t.mul(angle),height=amplitude.mul(lift)
  const xy=heading.add(binormal.mul(t.oneMinus())).add(drag.mul(t)).mul(t)
  const slope=heading.add(binormal.mul(t.mul(-2).add(1))).add(drag.mul(t.mul(2)))
  const deriv=vec3(slope,theta.cos().mul(angle).mul(height))
  fibreDirection(direction,pressure,deriv,tangent,across,normal)
  return vec3(xy,theta.sin().mul(height)).mul(span.mul(before).div(after.max(1e-8)))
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
