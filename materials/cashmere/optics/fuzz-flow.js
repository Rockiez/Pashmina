import { Vector3 } from 'three/webgpu'
import { mix, uniformArray, vec2, vec3 } from 'three/tsl'
import { SOURCE_SECONDS } from '../air-period.js'
import table from './fuzz-flow.json' with { type: 'json' }

// The convected currents and the moving core from scripts/updraft.mjs.
// Use the current deformed root and a first-order delay of the gust. The
// pose clock alone determines the field, even when seeking backwards.
export function airflow(p,clock) {
  const phase=clock.x, {x,y,z}=p
  const a=phase.mul(3).sub(y.mul(.47)).add(z.mul(.32))
  const c=phase.mul(7).sub(y.mul(1.06)).sub(x.mul(.58)).add(z.mul(.41))
    .add(phase.sub(z.mul(.8)).cos().mul(.64))
  const d=phase.mul(11).sub(y.mul(1.92)).add(x.mul(.92)).add(z.mul(.6))
    .add(phase.mul(4).add(x.mul(.6)).sin().mul(.28))
  const cx=x.sub(a.sin().mul(.74)).sub(c.sin().mul(.22))
  const cz=z.sub(a.sub(.6).cos().mul(.94)).sub(phase.sin().mul(.4))
  const core=cx.mul(cx).mul(-.38).sub(cz.mul(cz).mul(.20)).exp()
  const speed=clock.y.add(z.mul(.052).sub(y.mul(.126)).mul(clock.z)).clamp(.46,1.65)
  const swirl=speed.mul(.26).add(.74)
  return vec3(
    a.cos().mul(.75).add(c.cos().mul(.71)).sub(d.sin().mul(.38)).sub(core.mul(cz).mul(.37)).mul(swirl),
    speed.mul(.75).add(.29).add(core.mul(speed).mul(c.sin().mul(.67).sub(y.mul(.17)).add(2.9)))
      .add(d.cos().mul(.54)).add(a.sin().mul(.41)),
    a.sin().mul(.85).add(c.add(.6).sin().mul(.48)).add(d.cos().mul(.46)).add(core.mul(cx).mul(.43)).mul(swirl)
  )
}

// No last-frame state. The 15 s source is periodic, including its cubic
// tangents. Two short delays let each lock sample its own compliance.
const {cols,rows,frames}=table
const nodes=(cols+1)*(rows+1)
export const shortDelay=.028,longDelay=.143
export const frequency=2*Math.PI/SOURCE_SECONDS
let bytes
function sample(data,offset,t,flight,detail,gain){
  // Same source-time warp as assembly/drape.ts, with its derivative.
  const p=t*frequency
  const time=t+flight*.31*Math.sin(2*p)+detail*.46*Math.sin(p)
  const rate=1+frequency*(flight*.62*Math.cos(2*p)+detail*.46*Math.cos(p))
  const x=time*frames/SOURCE_SECONDS,j=Math.floor(x),h=x-j
  const w=-.5*h*(1-h)**2,z=-.5*h*h*(1-h),u=1-h-2*w+z,v=h+w-2*z
  const k=l=>(((j+l)%frames+frames)%frames)*3*nodes
  const a=k(-1),b=k(0),c=k(1),d=k(2),s=gain*rate*table.scale
  const at=i=>s*(w*bytes[a+i]+u*bytes[b+i]+v*bytes[c+i]+z*bytes[d+i])
  for(let i=0,l=0;i<nodes;i++,l+=3)data[i+offset].set(at(l),at(l+1),at(l+2))
}

export function fuzzFlow(){
  bytes??=Int8Array.from(atob(table.base64),c=>c.charCodeAt(0))
  const data=Array.from({length:2*nodes},()=>new Vector3())
  const field=uniformArray(data,'vec3')
  function advance(time,lens,gain){
    const {flight=0,detail=0}=lens??{}
    // In the wind-only plate the backing is stationary. On release its
    // motion is reintroduced with the same ramp as the pressure envelope.
    if(!gain){for(const v of data)v.set(0,0,0);return}
    const t=((time%SOURCE_SECONDS)+SOURCE_SECONDS)%SOURCE_SECONDS
    sample(data,0,t-shortDelay,flight,detail,gain)
    sample(data,nodes,t-longDelay,flight,detail,gain)
  }
  function velocity(uv,lag){
    const cell=uv.saturate().mul(vec2(cols,rows))
    const grid=cell.floor().min(vec2(cols-1,rows-1)),t=cell.sub(grid)
    const i=grid.x.add(grid.y.mul(cols+1)).toInt()
    const get=j=>field.element(i.add(j))
    const row=k=>mix(get(k),get(k+1),t.x)
    const patch=k=>mix(row(k),row(k+cols+1),t.y)
    return mix(patch(0),patch(nodes),lag)
  }
  return {advance,velocity,data}
}
