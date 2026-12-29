// All positions are flat xyz arrays in metres. A sampler owns its scratch space
// and never uses the caller's previous output as simulation state.
function numbers(name, values, size) {
  if (!Number.isInteger(size) || !(Array.isArray(values) || ArrayBuffer.isView(values)) || values.length !== size)
    throw new TypeError(`${name} must contain ${size} numbers`)
  for (let i = 0; i < size; i++) {
    if (!Number.isFinite(values[i])) throw new RangeError(`${name}[${i}] must be finite`)
  }
  return values
}

function checkMesh({positions, indices}) {
  if (!(positions instanceof Float32Array) || positions.length < 9 || positions.length % 3)
    throw new TypeError('mesh.positions must be Float32 xyz triples')
  numbers('mesh.positions', positions, positions.length)
  if (!(indices instanceof Uint32Array) || !indices.length || indices.length % 3)
    throw new TypeError('mesh.indices must be Uint32 triangle triples')
  for (const index of indices) {
    if (index >= positions.length / 3) throw new RangeError('mesh index out of bounds')
  }
}

function same(a, b) {
  if (a === b) return true
  if (a.length !== b?.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function overlaps(a, b) {
  return a.buffer === b.buffer && a.byteOffset < b.byteOffset + b.byteLength &&
    b.byteOffset < a.byteOffset + a.byteLength
}

function sampler(source, vertexCount, duration, loop, evaluate) {
  const size = vertexCount * 3
  return {
    vertexCount, duration, loop,
    assertMesh(mesh) {
      if (mesh.positions.length !== size || (source &&
        (!same(source.positions, mesh.positions) || !same(source.indices, mesh.indices))))
        throw new RangeError('Motion does not match the mesh rest positions or topology')
    },
    sample(time, rest, out) {
      if (!Number.isFinite(time)) throw new RangeError('Motion time must be finite')
      if (!(rest instanceof Float32Array) || !(out instanceof Float32Array) ||
        rest.length !== size || out.length !== size)
        throw new TypeError(`Motion requires rest and out Float32Arrays of length ${size}`)
      if (source && !same(source.positions, rest)) throw new RangeError('Motion rest positions mismatch')
      if (overlaps(rest, out) || (source && overlaps(source.positions, out)))
        throw new RangeError('Motion output must not overwrite rest positions')
      evaluate(time, out)
    }
  }
}

function interpolate(a, b, alpha, out) {
  if (alpha === 1) return out.set(b)
  for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * alpha
}

/** Fixed-topology absolute poses. Include a copy of the first pose at the end for a seamless loop. */
export function createFrameMotion(mesh, {frames, times, loop = true}) {
  checkMesh(mesh)
  if (!Array.isArray(frames) || frames.length < 2) throw new TypeError('Provide at least two frames')
  if (typeof loop !== 'boolean') throw new TypeError('loop must be a boolean')
  const keys = Float64Array.from(numbers('times', times, frames.length))
  if (keys[0] !== 0) throw new RangeError('Frame times must start at 0 seconds')
  for (let i = 1; i < keys.length; i++) {
    if (keys[i] <= keys[i - 1]) throw new RangeError('Frame times must be strictly increasing')
  }
  const poses = Array.from(frames, (frame, i) => {
    const pose = Float32Array.from(numbers(`frames[${i}]`, frame, mesh.positions.length))
    if (!pose.every(Number.isFinite)) throw new RangeError('Frame positions exceed Float32 range')
    return pose
  })
  const duration = keys[keys.length - 1]
  return sampler(mesh, mesh.positions.length / 3, duration, loop, (time, out) => {
    let t = loop ? time % duration : Math.max(0, Math.min(time, duration))
    if (t < 0) t += duration
    let lo = 0, hi = keys.length - 1
    while (hi > lo + 1) {
      const mid = (lo + hi) >>> 1
      if (keys[mid] <= t) lo = mid
      else hi = mid
    }
    interpolate(poses[lo], poses[hi], (t - keys[lo]) / (keys[hi] - keys[lo]), out)
  })
}

// Write an oriented unit normal, returning twice the current face area.
function normal(p, a, b, c, n) {
  const ux = p[b] - p[a], uy = p[b+1] - p[a+1], uz = p[b+2] - p[a+2]
  const vx = p[c] - p[a], vy = p[c+1] - p[a+1], vz = p[c+2] - p[a+2]
  const x = uy*vz - uz*vy, y = uz*vx - ux*vz, z = ux*vy - uy*vx
  const area = Math.sqrt(x*x + y*y + z*z)
  if (area) {
    n[0] = x / area
    n[1] = y / area
    n[2] = z / area
  }
  return area
}

// Weighted tangent-plane projections (Phong tessellation). An anchor on
// an edge references only its two endpoints, on either adjacent triangle.
function planes(p, indices, axes, temp) {
  axes.fill(0)
  for (let i=0; i<indices.length; i+=3) {
    const area = normal(p, 3*indices[i], 3*indices[i+1], 3*indices[i+2], temp)
    if (!area) continue
    for (let j=i; j<i+3; j++) {
      const id = 3*indices[j]
      for (let k=0; k<3; k++) axes[id+k] += area * temp[k]
    }
  }
  for (let j=0; j<axes.length; j+=3) {
    const scale = 1 / (Math.hypot(axes[j],axes[j+1],axes[j+2]) || 1)
    axes[j] *= scale
    axes[j+1] *= scale
    axes[j+2] *= scale
  }
}

function projectAnchor(point, pose, axes, corners, weights, j, strength, correction) {
  correction.fill(0)
  for (let i=j; i<j+3; i++) {
    const v = corners[i]
    let d = 0
    for (let k=0; k<3; k++) d += (pose[v+k]-point[k])*axes[v+k]
    for (let k=0; k<3; k++) correction[k] += d*axes[v+k]*weights[i]
  }
  for (let k=0; k<3; k++) point[k] += strength*correction[k]
}

/** Map one driver face and three barycentric weights to each output vertex.
 * Optional target pins the mapping to a specific layout, even on meshes
 * of the same size. Smooth positions before applying the signed offset. */
export function bindMotion(driverMesh, motion, {triangles, weights, offsets, smooth = 0, target}) {
  checkMesh(driverMesh)
  const {positions, indices} = driverMesh
  if (typeof motion?.sample !== 'function') throw new TypeError('Driver motion must supply sample()')
  if (motion.duration !== undefined && (!Number.isFinite(motion.duration) || motion.duration <= 0))
    throw new RangeError('Driver motion duration must be positive and finite')
  motion.assertMesh?.(driverMesh)
  if (motion.vertexCount !== undefined && motion.vertexCount !== positions.length / 3)
    throw new RangeError('Driver motion vertex count mismatch')
  const count = triangles?.length
  if (!count) throw new TypeError('Provide a driver triangle per output vertex')
  if (target) {
    checkMesh(target)
    if (target.positions.length !== 3*count) throw new RangeError('Binding target vertex count mismatch')
  }
  if (!Number.isFinite(smooth) || smooth < 0 || smooth > 1) throw new RangeError('smooth must be in [0,1]')
  numbers('triangles', triangles, count)
  const w = Float64Array.from(numbers('weights', weights, 3 * count))
  const d = offsets === undefined ? null : Float64Array.from(numbers('offsets', offsets, count))
  const corners = new Uint32Array(w.length)
  for (let i = 0; i < count; i++) {
    const face = triangles[i], j = i * 3
    if (!Number.isInteger(face) || face < 0 || face >= indices.length / 3)
      throw new RangeError(`triangles[${i}] is not a driver triangle`)
    const sum = w[j] + w[j+1] + w[j+2]
    if (Math.min(w[j], w[j+1], w[j+2]) < 0 || Math.abs(sum - 1) > 1e-5)
      throw new RangeError(`Vertex ${i} requires non-negative barycentric weights summing to 1`)
    for (let k = 0; k < 3; k++) {
      corners[j+k] = 3 * indices[3*face+k]
      w[j+k] /= sum
    }
  }
  const pose = new Float32Array(positions.length), n = new Float64Array(3)
  const axes = smooth ? new Float64Array(positions.length) : null
  const point = new Float64Array(3), correction = new Float64Array(3)
  return sampler(target, count, motion.duration, motion.loop, (time, out) => {
    if (overlaps(positions, out)) throw new RangeError('Output overlaps driver rest positions')
    pose.fill(NaN)
    motion.sample(time, positions, pose)
    numbers('driver pose', pose, pose.length)
    if (axes) planes(pose, indices, axes, n)
    for (let j = 0; j < w.length; j += 3) {
      const a = corners[j], b = corners[j+1], c = corners[j+2], offset = d ? d[j/3] : 0
      if (offset && !normal(pose, a, b, c, n))
        throw new RangeError(`Offset for vertex ${j/3} requires a non-degenerate driver face`)
      for (let k = 0; k < 3; k++)
        point[k] = w[j]*pose[a+k] + w[j+1]*pose[b+k] + w[j+2]*pose[c+k]
      if (axes) projectAnchor(point, pose, axes, corners, w, j, smooth, correction)
      for (let k = 0; k < 3; k++) {
        out[j+k] = point[k] + offset*n[k]
        if (!Number.isFinite(out[j+k])) throw new RangeError('Bound position exceeds Float32 range')
      }
    }
  })
}

// Lump face mass at the vertices. Soft links between opposite corners of
// adjacent triangles approximate bending. Their chords do not encode fold sign.
function constraints({positions: rest, indices}, pins, bend) {
  const count = rest.length / 3, inverse = new Float64Array(count)
  const adjacent = new Map(), edges = [], chords = [], n = new Float64Array(3)
  const restArea = new Float64Array(indices.length / 3)
  const neighbors = Array.from({length: count}, () => [])
  function edge(a, b, opposite) {
    const key = Math.min(a,b) * count + Math.max(a,b)
    if (adjacent.has(key)) chords.push(opposite, adjacent.get(key))
    else {
      adjacent.set(key, opposite)
      edges.push(a,b)
      neighbors[a].push(b)
      neighbors[b].push(a)
    }
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i+1], c = indices[i+2]
    const area = normal(rest, 3*a, 3*b, 3*c, n)
    if (!area) throw new RangeError(`Degenerate wind triangle ${i/3}`)
    restArea[i/3] = area
    inverse[a] += area
    inverse[b] += area
    inverse[c] += area
    edge(a,b,c)
    edge(b,c,a)
    edge(c,a,b)
  }
  for (let i = 0; i < count; i++) if (inverse[i]) inverse[i] = 1 / inverse[i]
  // Propagate tension away from the nearest anchor. Biasing the positional
  // correction by graph distance avoids concentrating stretch at pinned edges.
  // Free components use ordinary inverse-mass corrections.
  const weight = new Float64Array(count).fill(-1)
  const queue = pins.slice()
  for (const index of queue) {
    if (!Number.isInteger(index) || index < 0 || index >= count) throw new RangeError('Invalid pin index')
    weight[index] = inverse[index] = 0
  }
  for (const a of queue) {
    for (const b of neighbors[a]) if (weight[b] < 0) {
      weight[b] = weight[a] + 1
      queue.push(b)
    }
  }
  for (let i = 0; i < count; i++) if (weight[i] < 0) weight[i] = inverse[i]
  const links = []
  function append(pairs, stiffness) {
    for (let i = 0; i < pairs.length; i += 2) {
      const a = pairs[i], b = pairs[i+1], sum = weight[a] + weight[b]
      if (!sum || !stiffness) continue
      const x = rest[3*a] - rest[3*b], y = rest[3*a+1] - rest[3*b+1], z = rest[3*a+2] - rest[3*b+2]
      links.push(3*a, 3*b, Math.sqrt(x*x + y*y + z*z), stiffness*weight[a]/sum, stiffness*weight[b]/sum)
    }
  }
  append(chords, bend)
  append(edges, 1.35) // successive over-relaxation for the hard distance constraints
  return {inverse, restArea, links: Float64Array.from(links)}
}

function project(p, links) {
  for (let i = 0; i < links.length; i += 5) {
    const a = links[i], b = links[i+1]
    const x = p[b] - p[a], y = p[b+1] - p[a+1], z = p[b+2] - p[a+2]
    const length = Math.sqrt(x*x + y*y + z*z)
    if (!length) continue
    const error = 1 - links[i+2] / length
    const da = links[i+3] * error, db = links[i+4] * error
    p[a] += da*x
    p[a+1] += da*y
    p[a+2] += da*z
    p[b] -= db*x
    p[b+1] -= db*y
    p[b+2] -= db*z
  }
}

const HZ = 180, DT = 1 / HZ

/**
 * Finite, seekable cloth simulation for a coarse driver. SI units, density in
 * kg/m², damping in 1/s. No collision detection, sewing or implicit anchors.
 */
export function createWindMotion(mesh, {
  pins = [], gravity = [0,-9.81,0], wind = [0,0,2.5], density = .18,
  damping = .85, bend = .08, gust = .42, iterations = 5, duration = 30
} = {}) {
  checkMesh(mesh)
  const g = Float64Array.from(numbers('gravity', gravity, 3))
  const [wx, wy, wz] = numbers('wind', wind, 3)
  if (![...g, wx, wy, wz].every(x => Number.isFinite(Math.fround(x))))
    throw new RangeError('Wind and gravity must be within Float32 range')
  numbers('wind parameters', [density, damping, bend, gust, iterations, duration], 6)
  if (density <= 0 || damping < 0 || bend < 0 || bend > 1 || gust < 0 || gust > 1)
    throw new RangeError('Require density > 0, damping >= 0 and bend, gust in [0,1]')
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 32)
    throw new RangeError('Wind iterations must be an integer in [1,32]')
  if (duration <= 0 || duration > 120) throw new RangeError('Wind duration must be in (0,120] seconds')
  const {positions, indices} = mesh
  pins = Array.from(numbers('pins', pins, pins?.length))
  const {inverse, restArea, links} = constraints(mesh, pins, bend)
  const drag = Math.exp(-damping * DT), n = new Float64Array(3)
  let p = Float64Array.from(positions), previous = p.slice(), next = p.slice(), tick = 0

  function advance() {
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        next[i+k] = inverse[i/3] ? p[i+k] + drag*(p[i+k] - previous[i+k]) + g[k]*DT*DT : p[i+k]
      }
    }
    const time = tick * DT
    for (let i = 0; i < indices.length; i += 3) {
      const a = 3*indices[i], b = 3*indices[i+1], c = 3*indices[i+2]
      if (!normal(p, a,b,c, n)) continue
      const x = p[a] + p[b] + p[c], y = p[a+1] + p[b+1] + p[c+1], z = p[a+2] + p[b+2] + p[c+2]
      const phase = .87*x + .61*y + .42*z
      const flow = 1 + gust*(.62*Math.sin(2.9*time - phase) + .38*Math.sin(6.8*time + 1.7*phase))
      const vx = flow*wx - (x - (previous[a] + previous[b] + previous[c])) * (HZ/3)
      const vy = flow*wy - (y - (previous[a+1] + previous[b+1] + previous[c+1])) * (HZ/3)
      const vz = flow*wz - (z - (previous[a+2] + previous[b+2] + previous[c+2])) * (HZ/3)
      // Two-sided quadratic drag. Use rest area to avoid stretch amplifying
      // pressure. Saturate at 20 m/s of normal relative air speed.
      const speed = Math.max(-20, Math.min(20, vx*n[0] + vy*n[1] + vz*n[2]))
      const strength = .6 * DT * Math.abs(speed)
      const impulse = restArea[i/3] * DT * speed * strength / (density + strength)
      for (let k = 0; k < 3; k++) {
        const vertex = indices[i+k], f = impulse * inverse[vertex]
        next[3*vertex] += f*n[0]
        next[3*vertex+1] += f*n[1]
        next[3*vertex+2] += f*n[2]
      }
    }
    for (let i = 0; i < iterations; i++) project(next, links)
    const old = previous
    previous = p
    p = next
    next = old
    tick++
  }

  // Store both Verlet states. After the first pass, even reverse scrubbing
  // costs at most one checkpoint interval. At most 65 pairs are retained.
  const interval = Math.max(30, Math.ceil(duration * HZ / 64))
  const cache = [[p.slice(), previous.slice()]]
  return sampler(mesh, positions.length / 3, duration, false, (time, out) => {
    const frame = Math.min(duration, Math.max(0, time)) * HZ
    const goal = Math.ceil(frame)
    const index = Math.min(cache.length - 1, Math.floor(goal / interval))
    if (goal < tick || index * interval > tick) {
      p.set(cache[index][0])
      previous.set(cache[index][1])
      tick = index * interval
    }
    while (tick < goal) {
      advance()
      if (tick === cache.length * interval) cache.push([p.slice(), previous.slice()])
    }
    interpolate(previous, p, frame - tick + 1, out)
    // Preserve the exact Float32 rest values of anchors, including signed zero.
    for (const v of pins) {
      out[3*v] = positions[3*v]
      out[3*v+1] = positions[3*v+1]
      out[3*v+2] = positions[3*v+2]
    }
    numbers('wind pose', out, out.length)
  })
}
