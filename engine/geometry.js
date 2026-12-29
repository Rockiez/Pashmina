// Coordinate contract: XYZ in metres, UV for artwork, grain in millimetres
// on the uncut cloth. None of these arrays aliases the caller's buffers.
function attribute(source, width, label) {
  if (source == null) return
  if (source.itemSize !== undefined) {
    if (source.itemSize !== width || !Number.isInteger(source.count) || !source.getX)
      throw new TypeError('Invalid ' + label + ' attribute')
    const array = new Float64Array(width * source.count)
    for (let i = 0; i < source.count; i++) {
      array[i * width] = source.getX(i)
      if (width > 1) array[i * width + 1] = source.getY(i)
      if (width > 2) array[i * width + 2] = source.getZ(i)
    }
    return array
  }
  if (!Array.isArray(source) && !ArrayBuffer.isView(source)) throw new TypeError('Expected array for ' + label)
  return source
}

function floats(source, width, name, length) {
  const data = attribute(source, width, name)
  if (!data?.length || data.length % width || (length != null && data.length !== length))
    throw new RangeError('Invalid length of ' + name)
  const copy = new Float32Array(data.length)
  for (let i = 0; i < data.length; i++) {
    if (!Number.isFinite(data[i]) || !Number.isFinite(copy[i] = data[i])) throw new RangeError('Invalid ' + name + ' at ' + i)
  }
  return copy
}

// Estimate metres per texture unit from the two columns of dP/dUV. Area
// weighting makes the estimate independent of the tessellation density.
// A single global estimate is deliberately conservative at island seams.
function measure(positions, indices, uv) {
  let u = 0, v = 0, area = 0
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2]
    const x = positions[3*b] - positions[3*a], y = positions[3*b+1] - positions[3*a+1], z = positions[3*b+2] - positions[3*a+2]
    const r = positions[3*c] - positions[3*a], s = positions[3*c+1] - positions[3*a+1], t = positions[3*c+2] - positions[3*a+2]
    const mass = Math.hypot(y*t-z*s, z*r-x*t, x*s-y*r)
    if (!mass) throw new RangeError('Degenerate triangle ' + i / 3)
    if (!uv) continue
    const du = uv[2*b] - uv[2*a], dv = uv[2*b+1] - uv[2*a+1]
    const eu = uv[2*c] - uv[2*a], ev = uv[2*c+1] - uv[2*a+1]
    const det = Math.abs(du*ev - dv*eu)
    if (det <= 1e-10 * Math.hypot(du, dv) * Math.hypot(eu, ev)) continue
    // A geometric mean limits the influence of a nearly collapsed UV island.
    u += mass * Math.log(Math.hypot(x*ev-r*dv, y*ev-s*dv, z*ev-t*dv) / det)
    v += mass * Math.log(Math.hypot(r*du-x*eu, s*du-y*eu, t*du-z*eu) / det)
    area += mass
  }
  if (area) return [1000 * Math.exp(u/area), 1000 * Math.exp(v/area)]
}

function project(p) {
  const axes = []
  for (let j = 0; j < 3; j++) {
    let low = Infinity, high = -Infinity
    for (let i = j; i < p.length; i += 3) {
      low = Math.min(low, p[i])
      high = Math.max(high, p[i])
    }
    axes.push({ j, low, span: high - low })
  }
  const [u, v] = axes.sort((a, b) => b.span - a.span).slice(0, 2).sort((a, b) => a.j - b.j)
  const uv = new Float32Array(p.length / 3 * 2)
  for (let i = 0; i < p.length / 3; i++) {
    uv[2*i] = (p[3*i+u.j] - u.low) / u.span
    uv[2*i+1] = (p[3*i+v.j] - v.low) / v.span
  }
  return { uv, pitch: [1000*u.span, 1000*v.span] }
}

export function createFabricMesh(source) {
  if (!source) throw new TypeError('A triangle mesh is required')
  const geometry = source.isBufferGeometry
  const positions = floats(geometry ? source.attributes.position : source.positions, 3, 'positions')
  const count = positions.length / 3
  const index = attribute(geometry ? source.index : source.indices, 1, 'indices')
  const size = index?.length ?? count
  if (!size || size % 3) throw new RangeError('Expected complete triangles')
  const indices = new Uint32Array(size)
  for (let i = 0; i < size; i++) {
    const j = index ? index[i] : i
    if (!Number.isInteger(j) || j < 0 || j >= count) throw new RangeError('Invalid index at ' + i)
    indices[i] = j
  }
  let uv = geometry ? source.attributes.uv : source.uv
  let grain = geometry ? source.attributes.grain : source.grain
  if (uv != null) uv = floats(uv, 2, 'uv', count * 2)
  const scale = measure(positions, indices, grain == null && uv)
  const projected = (!uv || (!scale && grain == null)) ? project(positions) : undefined
  if (grain != null) grain = floats(grain, 2, 'grain', count * 2)
  else {
    const pitch = scale ?? projected.pitch
    grain = (scale ? uv : projected.uv).map((x, i) => x * pitch[i % 2])
    if (!grain.every(Number.isFinite)) throw new RangeError('Cannot infer grain. Supply rest coordinates in millimetres.')
  }
  return { positions, indices, uv: uv ?? projected.uv, grain }
}

// A regular grid is one producer of triangles, never a renderer requirement.
// Rows progress bottom to top. The diagonal also matches Three's PlaneGeometry.
export function gridIndices(columns, rows) {
  if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || columns < 1 || rows < 1)
    throw new RangeError('Expected positive grid subdivisions')
  const index = new Uint32Array(columns * rows * 6)
  let k = 0
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
    const a = j * (columns + 1) + i, b = a + columns + 1
    index[k++] = a; index[k++] = a + 1; index[k++] = b
    index[k++] = b; index[k++] = a + 1; index[k++] = b + 1
  }
  return index
}
