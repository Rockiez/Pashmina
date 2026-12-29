import { ByteType, DataTexture, LinearFilter, RGBAFormat } from 'three/webgpu'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'

const cols = 256, rows = Math.round(cols * WIDTH / LENGTH)
const du = LENGTH / cols, dv = WIDTH / rows

// Signed, bilinearly filtered fibre lean. RG belongs to the face, BA to
// the reverse. Zero on either side leaves the woven normals untouched.
export class NapTrace {
  constructor() {
    const data = new Int8Array(cols * rows * 4)
    this.texture = new DataTexture(data, cols, rows, RGBAFormat, ByteType)
    this.texture.minFilter = this.texture.magFilter = LinearFilter
    this.texture.needsUpdate = true
    this.lean = new Float32Array(data.length)
    this.active = false
  }

  stroke(uv, dx, dy, pressed, back = false) {
    const travel = Math.hypot(dx, dy)
    if (!travel) return
    const x = uv.x * LENGTH, y = uv.y * WIDTH
    const last = this.previous
    let sx = 0, sy = 0
    if (last && last.back === back && last.pressed === pressed) {
      // A nearby pixel can lie on a distant fold. Interpolate only along
      // a short, continuous path in the original weave.
      const u = x - last.x, v = y - last.y
      const span = Math.hypot(u, v)
      if (span > 0 && span < Math.min(.36, .06 + 2.4 * travel)) {
        sx = u
        sy = v
        dx = u
        dy = v
      }
    }
    this.current = { x, y, back, pressed }
    this.active = true
    const radius = pressed ? .195 : .15
    const length = Math.hypot(dx, dy)
    const strength = (pressed ? 127 : 87) / length
    const steps = Math.max(1, Math.ceil(Math.hypot(sx, sy) / .05))
    const blend = 1 - Math.exp(-18 * travel / steps)
    for (let i = 0; i < steps; i++) {
      this.comb(x - sx * i / steps, y - sy * i / steps, radius,
        dx * strength, dy * strength, blend, back ? 2 : 0)
    }
    // The pressed furrow and the nap follow the same local yarns.
    return { u: dx / length, v: dy / length }
  }

  comb(x, y, radius, tx, ty, blend, channel) {
    const left = Math.max(0, Math.floor((x - radius) / du))
    const right = Math.min(cols, Math.ceil((x + radius) / du))
    const bottom = Math.max(0, Math.floor((y - radius) / dv))
    const top = Math.min(rows, Math.ceil((y + radius) / dv))
    for (let j = bottom; j < top; j++) {
      const ry = ((j + .5) * dv - y) / radius
      for (let i = left; i < right; i++) {
        const rx = ((i + .5) * du - x) / radius
        const falloff = 1 - rx * rx - ry * ry
        if (falloff <= 0) continue
        const k = (j * cols + i) * 4 + channel
        const w = blend * falloff * falloff
        this.lean[k] += (tx - this.lean[k]) * w
        this.lean[k+1] += (ty - this.lean[k+1]) * w
      }
    }
  }

  step(dt) {
    if (!this.active) return
    this.previous = this.current
    this.current = null
    // Decay in float so even the last bit recovers at high frame rates.
    const decay = Math.exp(-6.8 * dt)
    const { data } = this.texture.image
    let moving = false
    for (let i = 0; i < data.length; i++) {
      this.lean[i] *= decay
      data[i] = Math.round(this.lean[i])
      if (data[i]) moving = true
    }
    this.texture.needsUpdate = true
    this.active = moving
    if (!moving) {
      this.previous = null
      this.lean.fill(0)
    }
  }
}
