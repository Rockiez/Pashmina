import { MathUtils, Quaternion, Vector3 } from 'three/webgpu'
import { SOURCE_SECONDS } from './timing.js'

const {lerp}=MathUtils
export const sun=new Vector3(.57,.64,-.89).normalize()
// Two broad areas of daylight: a soft key and a higher rear opening.
// The camera looks down -Z. The visibility solver works in cloth space.
export const key = new Vector3(-.73, .56, .48).normalize()
const fromView = new Quaternion(), a = new Vector3(), b = new Vector3()
export function illuminate(api,rotation) {
  fromView.copy(rotation).invert()
  a.copy(key).applyQuaternion(fromView)
  b.copy(sun).applyQuaternion(fromView)
  api.windowAxes(a.x,a.y,a.z,b.x,b.y,b.z)
}

// Shared by the camera and the worker. The worker only needs the studio
// rotation to integrate occlusion. It never touches focus or the pointer.
export function turn(euler,time,roll,calm,portrait,near) {
  const hero=1-roll-calm,phase=time*Math.PI*2/SOURCE_SECONDS
  const pan=Math.sin(phase-.77),lift=Math.cos(phase+.44)
  // 01. A high, oblique portrait drifts across the returning fold.
  // 02. A shorter lens looks up under the crossing train.
  // 03. A long lens moves along the woven border.
  const x=hero*(.60+.108*lift)+roll*(-.29+.14*pan)+calm*(-.38+.06*lift)
  const y=hero*(.21+.136*pan)+roll*(-.73+.16*lift)+calm*(.47-.085*pan)
  const z=hero*(.52-.48*portrait+.037*pan)+roll*(-1.11+.81*portrait+.069*pan)-calm*.37
  euler.set(
    lerp(.35*roll-.32*calm,x,near),
    lerp(-.54*roll+.33*calm,y,near),
    lerp(roll*(.27-.19*portrait)-calm*.26,z,near),'ZXY')
}
