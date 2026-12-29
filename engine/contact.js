import { Ray, Triangle, Vector3 } from 'three/webgpu'

const vector = (xyz, name) => {
  if (xyz?.length !== 3 || !Array.from(xyz).every(Number.isFinite))
    throw new TypeError('Expected a finite ' + name + ' vector')
  return new Vector3(...xyz)
}

export function contactField({positions: rest, indices}, positions) {
  const ray = new Ray(), tri = new Triangle(), point = new Vector3(), bary = new Vector3()
  const a = new Vector3(), b = new Vector3()
  const depth = new Map()
  let graph
  function load(triangle, p) {
    if (!Number.isInteger(triangle) || triangle < 0 || triangle >= indices.length / 3)
      throw new RangeError('Unknown triangle')
    const k = 3 * triangle
    tri.a.fromArray(p, 3 * indices[k])
    tri.b.fromArray(p, 3 * indices[k+1])
    tri.c.fromArray(p, 3 * indices[k+2])
    return tri
  }

  // Keep the material point on its own face, even when the layout is
  // tiled or the surface folds against a second panel with the same UV.
  function locate({triangle, weights}, p = positions) {
    load(triangle, p)
    if (weights?.length !== 3 || !Array.from(weights).every(x => Number.isFinite(x) && x >= -1e-6) ||
        Math.abs(weights[0] + weights[1] + weights[2] - 1) > 1e-5)
      throw new RangeError('Invalid barycentric weights')
    return point.copy(tri.a).multiplyScalar(weights[0]).addScaledVector(tri.b, weights[1]).addScaledVector(tri.c, weights[2])
  }

  function pick(origin, direction) {
    ray.origin.copy(vector(origin, 'origin'))
    ray.direction.copy(vector(direction, 'direction')).normalize()
    if (ray.direction.lengthSq() === 0) throw new RangeError('A ray needs a direction')
    let best = Infinity, hit = null
    for (let i = 0; i < indices.length / 3; i++) {
      load(i, positions)
      if (!ray.intersectTriangle(tri.a, tri.b, tri.c, false, point)) continue
      const distance = point.distanceToSquared(ray.origin)
      if (distance >= best || !tri.getBarycoord(point, bary)) continue
      best = distance
      hit = {triangle: i, weights: bary.toArray(), point: point.toArray(),
        side: tri.getNormal(a).dot(ray.direction) > 0 ? -1 : 1}
    }
    return hit
  }

  // Adjacency by index only. No nearest-point welding of overlapping layers.
  function adjacency() {
    const edges = Array.from({length: rest.length / 3}, () => new Map())
    for (let k = 0; k < indices.length; k++) {
      const i = indices[k], j = indices[k%3 === 2 ? k-2 : k+1]
      const length = a.fromArray(rest, 3*i).distanceTo(b.fromArray(rest, 3*j))
      edges[i].set(j, length)
      edges[j].set(i, length)
    }
    return edges
  }

  function press(hit, radius, amount) {
    if (!(Number.isFinite(radius) && radius > 0 && Number.isFinite(amount) && amount >= 0))
      throw new RangeError('Invalid contact dimensions')
    locate(hit, rest)
    graph ??= adjacency()
    const distance = new Map(), queue = []
    function visit(i, d) {
      if (d >= radius || d >= (distance.get(i) ?? Infinity)) return
      queue.push(i)
      distance.set(i, d)
    }
    for (let k = 0; k < 3; k++) {
      const i = indices[3*hit.triangle+k]
      visit(i, point.distanceTo(a.fromArray(rest, 3*i)))
    }
    for (let at = 0; at < queue.length; at++) {
      const i = queue[at]
      for (const [j, step] of graph[i]) visit(j, distance.get(i) + step)
    }
    for (const [i, d] of distance) {
      const r = d / radius
      const f = (1 - r*r)**3 * (1 - 4.15*r*r)
      const value = (hit.side === -1 ? 1 : -1) * amount * f
      if (Math.abs(value) > Math.abs(depth.get(i) ?? 0)) depth.set(i, value)
    }
    return distance.size
  }

  function apply(normals, dt) {
    const recovery = Math.exp(-5.3 * dt)
    for (const [i, amount] of depth) {
      if (Math.abs(amount) < 1e-7) { depth.delete(i); continue }
      for (let j = 3*i; j < 3*i+3; j++) positions[j] += amount * normals[j]
      depth.set(i, amount * recovery)
    }
  }
  return { pick, point: hit => locate(hit).toArray(), press, apply,
    clear: () => depth.clear(), get active() { return depth.size > 0 } }
}
