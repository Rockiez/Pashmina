import { WIDTH } from '../materials/cashmere/dimensions.js'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const binary = process.argv[2] ?? new URL('../public/wind.wasm', import.meta.url)
const { instance: { exports: wasm } } = await WebAssembly.instantiate(
  await readFile(binary), { env: { abort() { throw Error('Wind simulation aborted') } } })

const nx = 144, ny = 72, stride = nx + 1, width = WIDTH, dt = 1 / 16
const count = stride * (ny + 1), ptr = wasm.__new(count * 12, 1)
const p = new Float32Array(wasm.memory.buffer, ptr, count * 3)
const hx = 5, hy = 4

// Signed twist on ~0.54 × 0.29 patches. Project the difference of opposite
// edges onto the normal of the diagonals. Rigid motion leaves it unchanged
// and any surface of the form row(i,t) + column(j,t) gives zero.
function sample(time, twist = new Float64Array(count)) {
  p.fill(NaN)
  wasm.shape(ptr, nx, ny, time, 0, 0)
  for (let j = hy+1; j < ny-hy; j++) for (let i = hx+1; i < nx-hx; i++) {
    const k = j * stride + i
    const a = 3 * (k - hy * stride - hx), b = a + 6 * hx
    const c = a + 6 * hy * stride, d = c + 6 * hx
    const x = p[b] - p[c], y = p[b+1] - p[c+1], z = p[b+2] - p[c+2]
    const u = p[d] - p[a], v = p[d+1] - p[a+1], w = p[d+2] - p[a+2]
    const X = y*w - z*v, Y = z*u - x*w, Z = x*v - y*u
    const dx = p[d] - p[c] - p[b] + p[a]
    const dy = p[d+1] - p[c+1] - p[b+1] + p[a+1]
    const dz = p[d+2] - p[c+2] - p[b+2] + p[a+2]
    twist[k] = (X*dx + Y*dy + Z*dz) / Math.hypot(X,Y,Z)
  }
  return twist
}

let prev = sample(0), now = sample(dt), next = new Float64Array(count)
const speeds = [], residuals = []
for (let frame = 1; frame < 24 / dt; frame++) {
  sample((frame + 1) * dt, next)
  // A single drifting pattern obeys T_t + vx T_x + vy T_y = 0, even for
  // diagonal travel. Fit the best velocity across the interior independently
  // at each instant, allowing the direction and speed to change over time.
  let xx = 0, xy = 0, yy = 0, xt = 0, yt = 0, tt = 0, n = 0
  for (let j = hy+2; j < ny-hy-1; j += 2) for (let i = hx+2; i < nx-hx-1; i += 2) {
    const k = j * stride + i
    const x = now[k+1] - now[k-1], y = now[k+stride] - now[k-stride]
    const t = (next[k] - prev[k]) / (2 * dt)
    xx += x*x; xy += x*y; yy += y*y
    xt += x*t; yt += y*t; tt += t*t; n++
  }
  assert(Number.isFinite(xx + yy + tt), `Invalid patch near t=${frame*dt}`)
  // Solve the 2×2 normal equations. Collinear gradients provide no
  // evidence for a second direction, so give those frames zero credit.
  const det = xx*yy - xy*xy
  const explained = det > 1e-8*xx*yy && tt > 0
    ? (yy*xt*xt - 2*xy*xt*yt + xx*yt*yt) / (det*tt) : 1
  residuals.push(Math.sqrt(Math.max(0, 1 - explained)))
  speeds.push(Math.sqrt(tt / n) / width)
  const reuse = prev
  prev = now
  now = next
  next = reuse
}

const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]
const slowest = Math.min(...speeds), when = (speeds.indexOf(slowest) + 1) * dt
const typical = median(speeds), residual = median(residuals)
const minSpeed = .002 // 0.2% of the shawl width per simulation second
console.log(`Spiral twist RMS (% width/s) min ${(100*slowest).toFixed(3)} at t=${when},` +
  ` median ${(100*typical).toFixed(3)}, single-drift residual ` +
  (typical > minSpeed ? `${(100*residual).toFixed(1)}%` : 'below motion threshold'))
assert(typical > minSpeed, 'Folds must change across both material axes')
assert(slowest > .05 * typical, `Near-stationary folds at t=${when}`)
assert(residual > .15, 'A single travelling pattern explains nearly all fold motion')
