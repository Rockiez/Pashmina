import assert from 'node:assert/strict'
import { bindMotion, createFrameMotion, createWindMotion } from '../engine/motion.js'

const mesh = {
  positions: new Float32Array([0,0,0, 1,0,0, 0,1,0, 1,1,0]),
  indices: new Uint32Array([0,1,2, 2,1,3])
}
const rest = mesh.positions, original = rest.slice()
const lift = z => rest.map((v, i) => i%3 === 2 ? z : v)
const pose = (motion, t, input = rest) => {
  const out = new Float32Array(input.length).fill(NaN)
  motion.sample(t, input, out)
  assert.ok(out.every(Number.isFinite), 'every output coordinate must be written')
  return out
}

// Irregular time keys, negative phase and exact endpoints.
const frames = [rest, lift(2), rest]
const clip = createFrameMotion(mesh, {frames, times: [0,.5,2]})
assert.equal(clip.duration, 2)
assert.equal(clip.vertexCount, 4)
assert.deepEqual(pose(clip, -.75), lift(1))
assert.deepEqual(pose(clip, 2.25, rest.slice()), lift(1))
assert.deepEqual(pose(clip, .5), lift(2))
assert.deepEqual(pose(clip, 2), rest)
const once = createFrameMotion(mesh, {frames: [rest, lift(3)], times: new Float32Array([0,1]), loop: false})
assert.deepEqual(pose(once, -10), rest)
assert.deepEqual(pose(once, 100), lift(3))
for (const times of [[0,1], [1,2,3], [0,1,1], [0,1,.9], [0,1,NaN]]) {
  assert.throws(() => createFrameMotion(mesh, {frames, times}), /times/)
}
for (const frame of [rest.slice(3), lift(Infinity), Array(12).fill(1e72)]) {
  assert.throws(() => createFrameMotion(mesh, {frames: [rest,frame], times: [0,1]}))
}
const reversed = {...mesh, indices: mesh.indices.slice().reverse()}
clip.assertMesh({...mesh, positions: rest.slice(), indices: mesh.indices.slice()})
assert.throws(() => clip.assertMesh(reversed), /topology/)
assert.throws(() => pose(clip, 0, lift(1)), /mismatch/)
assert.throws(() => pose(clip, Infinity), /time/)
assert.throws(() => clip.sample(0, rest, rest.slice(3)), /length/)
assert.throws(() => clip.sample(0, rest.slice(), rest), /overwrite/)
const shared = new Float32Array(rest.length+1)
shared.set(rest)
assert.throws(() => clip.sample(0, shared.subarray(0,-1), shared.subarray(1)), /overwrite/)

// A shared edge reconstructed from either face has identical positions.
const folded = rest.slice()
folded[11] = .8
const bent = createFrameMotion(mesh, {frames:[rest,folded],times:[0,1],loop:false})
const edge = {triangles:[0,1],weights:[0,.5,.5,.5,.5,0]}
const midpoints = pose(bindMotion(mesh,bent,{...edge,smooth:.8}),1,new Float32Array(6))
assert.deepEqual(midpoints.slice(0,3), midpoints.slice(3))
assert.throws(() => bindMotion(mesh,bent,{...edge,smooth:2}), /smooth/)
assert.throws(() => bindMotion(mesh,bent,{...edge,target:mesh}), /target/)
const locked = bindMotion(mesh,bent,{triangles:[0,0,0,1],weights:[1,0,0,0,1,0,0,0,1,0,0,1],smooth:.8,target:mesh})
assert.deepEqual(pose(locked,1),folded)
assert.throws(() => locked.assertMesh(reversed), /topology/)

// Explicit face mapping crosses a boundary and follows the flipped face normal.
const flip = createFrameMotion(mesh, {frames: [rest, rest.map((v,i) => i%3 === 1 ? -v : v)],
  times: [0,1], loop: false})
const map = {triangles: [0,1], weights: [.5,.25,.25, .25,.25,.5], offsets: [.125,-.25]}
const bound = bindMotion(mesh, flip, map)
const high = new Float32Array([.25,.25,.125, .75,.75,-.25])
assert.equal(bound.vertexCount, 2)
assert.equal(bound.duration, 1)
assert.equal(bound.loop, false)
assert.deepEqual(pose(bound, 0, high), high)
assert.deepEqual(pose(bound, 1, high), new Float32Array([.25,-.25,-.125, .75,-.75,.25]))
assert.throws(() => pose(bound, .5, high), /non-degenerate/)
const onFace = bindMotion(mesh, flip, {...map, offsets: undefined})
assert.deepEqual(pose(onFace, .5, high), new Float32Array([.25,0,0, .75,0,0]))
const subdivided = bindMotion(mesh, once, {
  triangles: new Uint32Array([0,0,0,1,1,1]),
  weights: new Float32Array([1,0,0, .5,.5,0, .5,0,.5, .5,.5,0, 0,.5,.5, 0,0,1])
})
const fine = new Float32Array([0,0,0, .5,0,0, 0,.5,0, .5,.5,0, 1,.5,0, 1,1,0])
assert.deepEqual(pose(subdivided, .5, fine), fine.map((v,i) => i%3 === 2 ? 1.5 : v))
const quarter = createFrameMotion(mesh, {frames: [rest, [0,0,0, 1,0,0, 0,0,1, 1,0,1]], times: [0,1], loop: false})
assert.deepEqual(pose(bindMotion(mesh, quarter, map), 1, high),
  new Float32Array([.25,-.125,.25, .75,.25,.75]))
assert.throws(() => bindMotion(reversed, flip, map), /topology/)
assert.throws(() => bindMotion(mesh, {sample() {}, duration: Infinity}, map), /duration/)
assert.throws(() => bound.assertMesh(mesh), /mesh/)
assert.throws(() => pose(bindMotion(mesh, {sample() {}}, map), 0, high), /driver pose/)
for (const invalid of [
  {triangles: [-1,0]}, {triangles: [.75,1]}, {triangles: [0,2]}, {offsets: [0]},
  {weights: [1,0,0]}, {weights: [-1,1,1, 0,0,1]}, {weights: [.5,.4,.2, 0,0,1]}, {offsets: [NaN,0]}
]) assert.throws(() => bindMotion(mesh, flip, {...map, ...invalid}))

// Tangential air at rest exerts no pressure. Both windings see the same
// two-sided force, which reverses with the flow and decreases with mass.
const calm = {gravity: [0,0,0], gust: 0}
const breeze = (options, source = mesh) => pose(createWindMotion(source, {...calm, ...options}), .1)
assert.deepEqual(breeze({wind: [4,0,0]}), rest)
const positive = breeze({wind: [0,0,2]})
assert.ok(positive[2] > 0)
assert.equal(positive[2], breeze({wind: [0,0,2]}, reversed)[2])
assert.equal(positive[2], -breeze({wind: [0,0,-2]})[2])
assert.ok(positive[2] > breeze({wind: [0,0,2], density: .36})[2])
assert.deepEqual(breeze({pins: [0,1,2,3]}), rest)
assert.ok(pose(createWindMotion(mesh, {wind: [0,0,0]}), .1)[1] < 0)
const hinge = bend => pose(createWindMotion(mesh, {...calm, pins: [0,1,2], bend}), .5).at(-1)
assert.ok(hinge(0) > hinge(.08) && hinge(.08) > hinge(1), 'stiffer bend limits hinge excursion')
for (const invalid of [
  {wind: [0,1]}, {wind: [Number.MAX_VALUE,0,0]}, {gravity: [0,NaN,0]}, {pins: [4]}, {pins: [.5]},
  {density: 0}, {iterations: .5},
  {bend: 1.2}, {gust: -.1}, {duration: Infinity}, {duration: 0}, {duration: 121}, {damping: -1}
]) assert.throws(() => createWindMotion(mesh, invalid))
assert.throws(() => createWindMotion({...mesh, positions: new Float32Array(12)}), /Degenerate/)

function grid(width, height) {
  const positions = [], indices = []
  for (let y = 0; y <= height; y++) for (let x = 0; x <= width; x++) {
    const i = positions.length / 3
    positions.push(x / width, -y / width, 0)
    if (x && y) indices.push(i-width-2,i-width-1,i-1, i-1,i-width-1,i)
  }
  return {positions: Float32Array.from(positions), indices: Uint32Array.from(indices)}
}

// A corner-supported sheet stresses edges next to the pins. Measure all
// triangle edges at 60 Hz, including the initial transient and two gusts.
const sheet = grid(16,12), pins = [0,16], motion = createWindMotion(sheet, {pins, duration: 3})
const length = (p,a,b) => Math.hypot(p[a]-p[b], p[a+1]-p[b+1], p[a+2]-p[b+2])
let peak = 0, sum = 0, count = 0
const history = []
for (let frame = 0; frame <= 180; frame++) {
  const p = pose(motion, frame / 60, sheet.positions)
  history.push(p)
  for (const v of pins) assert.deepEqual(p.subarray(3*v,3*v+3), sheet.positions.subarray(3*v,3*v+3))
  for (let i = 0; i < sheet.indices.length; i++) {
    const a = 3*sheet.indices[i], b = 3*sheet.indices[i%3 === 2 ? i-2 : i+1]
    const error = Math.abs(length(p,a,b) / length(sheet.positions,a,b) - 1)
    peak = Math.max(peak, error)
    sum += error
    count++
  }
}
assert.ok(peak < .05 && sum/count < .004, `unexpected edge strain ${peak}, ${sum/count}`)
assert.ok(history[90].at(-1) > .1, 'free edge should lift away from the rest plane')
for (const frame of [71,71,110,0,180,1,80,79,28]) {
  assert.deepEqual(pose(motion, frame/60, sheet.positions), history[frame])
}
assert.deepEqual(pose(motion, -1e9, sheet.positions), sheet.positions)
assert.deepEqual(pose(motion, 1e9, sheet.positions), history[180])
const fresh = createWindMotion(sheet, {pins, duration: 3})
assert.deepEqual(pose(fresh, 1.34567, sheet.positions), pose(motion, 1.34567, sheet.positions))
const storm = createWindMotion(sheet, {pins, wind: [0,0,1000], duration: 3})
assert.ok(pose(storm, 1e9, sheet.positions).every(x => Math.abs(x) < 2))

// Non-planar, non-grid topology, including an independent free component.
const islands = {
  positions: new Float32Array([0,0,0, .3,.2,.1, 0,.5,0, -.4,.3,0, -.2,-.3,0, .5,0,0, 1,0,0, .75,.3,0]),
  indices: new Uint32Array([0,1,2, 0,2,3, 0,3,4, 0,4,1, 5,6,7])
}
const long = createWindMotion(islands, {pins: [2,3], duration: 120, wind: [0,0,0]})
const last = pose(long, 120, islands.positions)
assert.ok(Math.abs(last[1]) < 1 && last[16] < -10, 'anchors should only support their own component')
pose(long, .325, islands.positions)
assert.deepEqual(pose(long, 1e9, islands.positions), last)
assert.deepEqual(rest, original)
console.log(`Fabric motion passed. ${count} edge samples, mean ${(100*sum/count).toFixed(3)}%, peak ${(100*peak).toFixed(3)}% strain.`)

if (process.argv.includes('--bench')) {
  for (const [w,h] of [[16,12], [40,25]]) {
    const input = grid(w,h), out = input.positions.slice(), ms = []
    const anchors = Array.from({length: w+1}, (_, i) => i)
    for (let run = 0; run < 3; run++) {
      const wind = createWindMotion(input, {pins: anchors})
      for (let i = 0; i < 360; i++) {
        const start = performance.now()
        wind.sample(i/60, input.positions, out)
        if (i >= 60) ms.push(performance.now() - start)
      }
    }
    ms.sort((a,b) => a-b)
    const mean = a => a.reduce((s, x) => s+x, 0) / a.length
    const q = f => ms[Math.ceil(ms.length*f)-1]
    console.log({vertices: out.length/3, triangles: input.indices.length/3, samples: ms.length,
      meanMS: mean(ms), medianMS: q(.5), p95MS: q(.95), p99MS: q(.99), slowest1MS: mean(ms.slice(-9))})
    const seek = createWindMotion(input, {pins: [0,w]})
    const start = performance.now()
    seek.sample(30, input.positions, out)
    const warm = performance.now()
    for (let i = 0; i < 30; i++) seek.sample((i*13.7)%30, input.positions, out)
    console.log({coldSeek30sMS: warm-start, warmSeekMeanMS: (performance.now()-warm)/30})
  }
}
