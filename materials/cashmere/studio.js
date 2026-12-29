import { Quaternion, Vector3 } from 'three/webgpu'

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
