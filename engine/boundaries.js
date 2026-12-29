import { createFabricMesh } from './geometry.js'

// Each half-edge is identified by its starting offset in the triangle list.
// Preserve both original endpoints across a UV split. Only adjacency uses
// the physical index, so a join never rewrites the pattern or the print.
export const nextCorner = k => k % 3 === 2 ? k-2 : k+1

export function traceBoundaries(input, weld) {
  if (typeof weld !== 'boolean') throw new TypeError('weld must be a boolean')
  const {positions, indices} = input.geometry
    ? {positions: input.reference, indices: input.geometry.index.array}
    : createFabricMesh(input)
  const n = positions.length / 3
  const physical = new Uint32Array(n), joins = new Map()
  const byPosition = weld && new Map()
  for (let i=0; i<n; i++) {
    physical[i] = i
    if (!weld) continue
    const k = 3*i, key = positions[k] + ',' + positions[k+1] + ',' + positions[k+2]
    const j = byPosition.get(key)
    if (j === undefined) byPosition.set(key,i)
    else {
      physical[i] = j
      if (!joins.has(j)) joins.set(j,[j])
      joins.get(j).push(i)
    }
  }
  const edges = new Map()
  for (let k=0; k<indices.length; k++) {
    const a = physical[indices[k]], b = physical[indices[nextCorner(k)]]
    const key = Math.min(a,b)*n + Math.max(a,b)
    const other = edges.get(key)
    if (other === undefined) edges.set(key,k)
    else {
      if (other === -1) throw new RangeError('Non-manifold edge at ' + a + ', ' + b)
      if (physical[indices[other]] === a) throw new RangeError('Inconsistent triangle winding at ' + a + ', ' + b)
      edges.set(key,-1)
    }
  }

  const outgoing = new Map()
  for (const k of edges.values()) if (k !== -1) {
    const a = physical[indices[k]]
    if (outgoing.has(a)) throw new RangeError('Non-manifold boundary at vertex ' + a)
    outgoing.set(a,k)
  }
  const loops = [], paths = []
  for (const start of outgoing.keys()) {
    const path = []
    let v = start
    do {
      const k = outgoing.get(v)
      if (k === undefined) throw new RangeError('Broken fabric boundary at vertex ' + v)
      path.push(k)
      outgoing.delete(v)
      v = physical[indices[nextCorner(k)]]
    } while (v !== start)
    paths.push(Uint32Array.from(path))
    loops.push(Uint32Array.from(path, k => indices[k]))
  }
  return {loops, paths, joins: Array.from(joins.values())}
}

/**
 * Oriented outgoing source indices, one cyclic array per outer or inner rim.
 * The first vertex is not repeated. Tangent × face normal points outward.
 * weld joins exactly coincident rest positions, including across UV splits.
 * @param {import('../fabric.js').FabricSurface | import('../fabric.js').MeshSource} input
 * @param {{weld?: boolean}} [options]
 * @returns {Uint32Array[]}
 */
export function boundaryLoops(input, {weld = false} = {}) {
  return traceBoundaries(input,weld).loops
}
