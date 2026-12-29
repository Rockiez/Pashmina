import { Vector4 } from 'three/webgpu'
import { dot, modelViewMatrix, positionLocal, smoothstep, uniform, varying, vec2, vec4 } from 'three/tsl'
import { airflow, fuzzFlow } from './fuzz-flow.js'

// Advance from the same delayed air sample as the long hairs. The fourth
// lane is zero until there is a wind source. No wall time or frame state.
export function pileAir(){
  return {clock:uniform(new Vector4(0,0,0,0)),flow:fuzzFlow()}
}

// Interpolate velocity, not phase or shading. Local pressure and the
// direction of the warp are evaluated on the actual side in view.
export function surfaceWind(air,coord){
  const wind=airflow(positionLocal,air.clock.xyz)
  const moving=air.flow.velocity(coord,.38)
  return varying(modelViewMatrix.mul(vec4(wind.sub(moving),0)).xyz)
}

// mm in rest space. Each whorl opens quickly and relaxes over a longer
// arc. Integer harmonics close on the same 15 s pressure solution. The
// two scales interrupt one another so no travelling line sweeps the hem.
export function tuftMotion({at,clock,relative,u,w,n,pressure,delay=0}){
  const x=at.x,y=at.y
  const a=x.mul(.384).sub(y.mul(.28)).sin()
  const b=y.mul(1.081).add(x.mul(.706)).cos()
  const origin=x.mul(.885).sub(y.mul(.633)).add(a.mul(3.4)).add(b.mul(1.52))
  const q=clock.x.mul(13).sub(origin).sub(delay)
  const r=clock.x.mul(9).add(x.mul(.572)).add(y.mul(1.33)).sub(a.mul(2.3)).sub(delay)
  const pulse=t=>smoothstep(-.33,1,t.add(t.sin().mul(.54)).sin())
  const free=pressure.saturate().oneMinus()
  const square=dot(relative,relative)
  const inv=square.add(1).inverseSqrt()
  const along=vec2(dot(relative,u),dot(relative,w)).mul(inv)
  const normal=dot(relative,n).mul(inv)
  const strength=square.div(square.add(1.12)).mul(clock.w).mul(free)
  const open=normal.mul(.31).add(.84)
  const locks=pulse(q).mul(.77).add(pulse(r).mul(.32))
  const response=strength.mul(locks).mul(open).mul(b.mul(.20).add(.93)).toVar()
  const roll=vec2(along.y.negate(),along.x).mul(r.cos().mul(.32))
  return {rise:response,lean:along.add(roll).mul(response),strength}
}
