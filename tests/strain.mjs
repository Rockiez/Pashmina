import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Pass a different binary as the first argument to compare with a saved build.
const binary = process.argv[2] ?? new URL('../public/wind.wasm', import.meta.url)
const { instance: { exports: wasm } } = await WebAssembly.instantiate(
  await readFile(binary), { env: { abort() { throw Error('Wind simulation aborted') } } })

const frames = 25
const failures = []
const modes = [
  ['Spiral', 0, 0], ['Flight', 1, 0], ['Macro', 0, 1],
  ['Spiral/Flight', .5, 0], ['Flight/Macro', .5, .5], ['Macro/Spiral', 0, .5],
  ['All three', 1 / 3, 1 / 3]
]

// Percentiles use all edges (or triangles). Keep full precision for the limit.
class Samples {
  constructor(size) {
    this.values = new Float32Array(frames * size)
    this.count = 0
    this.max = 0
  }
  add(value, time, i, j) {
    this.values[this.count++] = value
    if (value > this.max) {
      this.max = value
      this.where = `t=${time.toFixed(3)} grid=(${i},${j})`
    }
  }
  summary(label, limit) {
    assert.equal(this.count, this.values.length, label)
    if (this.max > limit) failures.push(`${label} ${this.max.toFixed(4)} > ${limit} at ${this.where}`)
    this.values.sort()
    const percentile = p => this.values[Math.ceil(this.count * p) - 1]
    return [percentile(.95), percentile(.99), this.max].map(x => x.toFixed(4)).join('/')
  }
}

function measure(nx, ny) {
  const stride = 3 * (nx + 1)
  const count = stride * (ny + 1)
  const ptr = wasm.__new(count * 4, 1)
  const pos = new Float32Array(wasm.memory.buffer, ptr, count)
  const dx = LENGTH / nx, dy = WIDTH / ny

  for (const [mode, vortex, calm] of modes) {
    const label = `${nx}×${ny} ${mode}`
    const warp = new Samples(nx * (ny + 1)), weft = new Samples((nx + 1) * ny)
    const shear = new Samples(2 * nx * ny)

    // PlaneGeometry splits each quad between its (+x) and (+y) vertices.
    // Measure departure from 90° at both remaining corners. Count shared
    // edges only once, including the last row and column on the second pass.
    function corner(i, j, sign, time) {
      const k = j * stride + i * 3, a = k + sign * 3, b = k + sign * stride
      const x = pos[a] - pos[k], y = pos[a+1] - pos[k+1], z = pos[a+2] - pos[k+2]
      const u = pos[b] - pos[k], v = pos[b+1] - pos[k+1], w = pos[b+2] - pos[k+2]
      const length = Math.sqrt(x*x + y*y + z*z), width = Math.sqrt(u*u + v*v + w*w)
      if (!(length > 0 && width > 0 && Number.isFinite(length + width))) {
        assert.fail(`${label} invalid edge at t=${time} grid=(${i},${j})`)
      }
      if (sign > 0 || j === ny) warp.add(Math.abs(length / dx - 1) * 100, time, i, j)
      if (sign > 0 || i === nx) weft.add(Math.abs(width / dy - 1) * 100, time, i, j)
      const cosine = Math.abs(x*u + y*v + z*w) / (length * width)
      shear.add(Math.asin(Math.min(1, cosine)) * 180 / Math.PI, time, i, j)
    }
    for (let frame = 0; frame < frames; frame++) {
      const time = frame * .947
      pos.fill(NaN)
      wasm.shape(ptr, nx, ny, time, vortex, calm)
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        corner(i, j, 1, time)
        corner(i + 1, j + 1, -1, time)
      }
    }
    console.log(label.padEnd(28),
      warp.summary(label + ' warp %', 3),
      weft.summary(label + ' weft %', 3),
      shear.summary(label + ' shear °', 10))
  }
}

console.log('Local absolute strain p95/p99/max — warp %, weft %, angular shear °')
measure(144, 72)
measure(216, 104)
assert.equal(failures.length, 0, failures.join('\n'))
