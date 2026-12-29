import assert from 'node:assert/strict'
import { Color, Mesh, PlaneGeometry, Vector3 } from 'three/webgpu'
import { uniform } from 'three/tsl'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'
import { NapTrace } from '../src/nap-trace.js'
import { createWeave } from '../materials/cashmere/weave.js'
import { Brush } from '../src/brush.js'

const trace = new NapTrace()
const { width, height, data } = trace.texture.image
const uv = (x, y) => ({ x: .5 + x / LENGTH, y: .5 + y / WIDTH })
function read(x, y, channel = 0) {
  const p = uv(x, y)
  return data[4 * (Math.floor(p.y * height) * width + Math.floor(p.x * width)) + channel]
}
const idleVersion = trace.texture.version
trace.stroke(uv(0, 0), 0, 0, true)
trace.step(1/60)
assert.equal(trace.active, false)
assert.equal(trace.texture.version, idleVersion, 'Idle nap must not cause texture uploads')

trace.stroke(uv(0, 0), .12, 0, true)
trace.step(1/60)
const peak = read(0, 0)
assert(peak > read(.1, 0) && read(.1, 0) > 0)
assert(peak > read(0, .1) && read(0, .1) > 0)
assert.equal(read(0, 0, 2), 0, 'Brushing the face affected the reverse')
for (let i = 0; i < data.length; i += 4) {
  if (!data[i]) continue
  const x = ((i/4 % width + .5) / width - .5) * LENGTH
  const y = ((Math.floor(i/4 / width) + .5) / height - .5) * WIDTH
  assert(Math.hypot(x, y) < .22, 'Stroke escaped the fingertip')
}

// A small screen movement across a depth discontinuity skips a large
// distance in the weave. There must be no line across the hidden surface.
trace.stroke(uv(1, 0), -.02, 0, true)
trace.step(1/60)
assert(read(1, 0) < 0)
assert.equal(read(.5, 0), 0)
trace.stroke(uv(1, .30), 0, .18, true, true)
trace.step(1/60)
assert(read(1, .30, 3) > 0)
assert.equal(read(1, .30, 1), 0)
assert.equal(read(1, .08, 3), 0, 'Contact joined opposite sides of the cloth')

let frames = 0, last = peak
while (trace.active && frames < 120) {
  trace.step(1/120)
  assert(read(0, 0) <= last)
  last = read(0, 0)
  frames++
}
assert(frames / 120 > .65 && frames / 120 < .85)
assert.equal(trace.active, false)
assert(data.every(v => v === 0), 'Recovery must return exactly to neutral')
const version = trace.texture.version
trace.step(1/60)
assert.equal(trace.texture.version, version)

// A fast continuous pass must still comb the fibres between frame samples.
// Here a tilted fold maps a horizontal hand movement onto the weft.
trace.stroke(uv(0, 0), .02, 0, false)
trace.step(1/60)
trace.stroke(uv(0, .32), .22, 0, false)
trace.step(1/60)
assert(read(0, .16, 1) > 0, 'A continuous stroke left a gap')
assert.equal(read(0, .16), 0, 'Lean ignored the direction of the weave')

// Single contact on a turned flap, before there is a second UV to use.
// The viewer arranges its grid rows from the lower hem upwards.
const patch = new Mesh(new PlaneGeometry(LENGTH, WIDTH, 4, 4).scale(1,-1,1))
for (const [angle, side, axis, sign] of [
  [0,1,0,1], [Math.PI/2,1,1,-1], [Math.PI,1,0,-1], [-Math.PI/2,-1,1,1]
]) {
  patch.rotation.z=angle
  const finger=new Brush(4,4)
  finger.stroke({object:patch,uv:uv(0,0),normal:new Vector3(0,0,side),
    face:{normal:new Vector3(0,0,1)}},.1,0,true,1/60)
  finger.trace.step(1/60)
  const k=4*(height/2*width+width/2)+(side<0?2:0)
  const lean=finger.trace.texture.image.data
  assert(lean[k+axis]*sign>20 && !lean[k+1-axis], 'First contact ignored the turned fold')
  finger.trace.texture.dispose()
}
patch.geometry.dispose()
patch.material.dispose()

const material = createWeave(uniform(new Color(0xffffff)), trace)
const samples = new Set()
material.colorNode.traverse(n => {
  if (n.isTextureNode && n.value === trace.texture) samples.add(n)
})
assert.equal(samples.size, 1, 'The weave should sample one shared nap texture')
material.dispose()
console.log('Nap recovered in', (frames/120).toFixed(2), 's after last stroke')
