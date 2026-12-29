import { skinLayout } from './skin.js'
import { Vector3 } from 'three/webgpu'
import { createFabricSurface } from './surface.js'
import { nextCorner, traceBoundaries } from './boundaries.js'
export { boundaryLoops } from './boundaries.js'

/**
 * @typedef {boolean | number} Hem False is a straight cut wall. True rolls a
 * diameter of 1.5 body gauges. A positive number specifies a radius in mm.
 * @typedef {{a: number, b: number, loop: number, edge: number}} BoundaryEdge
 * @typedef {number | ArrayLike<number>} Gauge Thickness in mm, uniform or per source vertex.
 * @typedef {{thicknessMM?: Gauge, hem?: Hem | ((edge: BoundaryEdge) => Hem),
 *   segments?: number, weld?: boolean}} ConstructionOptions
 * @typedef {object} FabricConstruction
 * @property {BufferGeometry} geometry Two caps followed by a ring for each
 * interior arc step. XYZ in metres, grain in mm, UV in print coordinates,
 * warp = tangent XYZ and handedness, skinSide = +1/front to -1/back.
 * @property {Uint32Array[]} loops Ordered boundary indices without repeated endpoints.
 * @property {Uint8Array[]} rolled Per-edge inclusion in the rounded binding, in loop order.
 * @property {Uint32Array[]} paths Matching offsets into the original triangle index buffer.
 * @property {Float32Array} radius Local half-thickness per source vertex in metres.
 * @property {Uint32Array} source Source vertex for each expanded vertex.
 * @property {number} segments Even number of strips across each rounded edge.
 * @property {(loop: number, edge: number, step?: number, atEnd?: boolean) => number} rim
 * Default to the outermost arc at the start. atEnd keeps the current
 * edge's own UV island when the following edge begins at a seam.
 * @property {(pose?: BufferGeometry, thicknessMM?: Gauge) => BufferGeometry} update
 * Read a sampled pose with the same vertex order. Reuses all geometry buffers.
 * @property {() => void} dispose Releases only resources owned by the construction.
 */

function checkSize(value, label) {
  if (!Number.isFinite(value) || value <= 0 || value > 100)
    throw new RangeError(label + ' must be positive and at most 100 mm')
}

// Continue the pattern over the arc with the rest triangle's local metric.
// Use its two 3D edge vectors as a basis, including on mirrored UV islands.
function continuation(rest, index, k, previous, id, next, uv, grain) {
  const a = index[k], b = index[nextCorner(k)], c = index[nextCorner(nextCorner(k))]
  const at = i => new Vector3().fromArray(rest,3*i)
  const ab = at(b).sub(at(a)), ac = at(c).sub(at(a))
  const n = new Vector3().crossVectors(ab,ac).normalize()
  const t = at(id).sub(at(previous)).normalize().add(at(next).sub(at(id)).normalize())
  const out = t.cross(n).normalize()
  const rejection = ac.clone().addScaledVector(ab,-ac.dot(ab)/ab.lengthSq())
  const y = out.dot(rejection)/rejection.lengthSq()
  const x = (out.dot(ab) - y*ac.dot(ab))/ab.lengthSq()
  const slope = (field,d) => x*(field[2*b+d]-field[2*a+d]) + y*(field[2*c+d]-field[2*a+d])
  return [slope(uv,0), slope(uv,1), slope(grain,0), slope(grain,1)]
}

/**
 * Extrude a fixed, consistently oriented triangle surface, including holes
 * and separate panels. A passed surface remains owned by the caller.
 * @param {import('../fabric.js').FabricSurface | import('../fabric.js').MeshSource} input
 * @param {ConstructionOptions} [options]
 * @returns {FabricConstruction}
 */
export function createFabricConstruction(input, {
  thicknessMM = .68, hem = true, segments = 8, weld = false
} = {}) {
  if (!Number.isInteger(segments) || segments < 2 || segments > 64 || segments % 2)
    throw new RangeError('segments must be even, between 2 and 64')
  const surface = input?.geometry ? input : createFabricSurface(input)
  const {loops, paths, joins} = traceBoundaries(surface,weld)
  const n = surface.vertexCount, rest = surface.reference
  const index = surface.geometry.index.array
  const {uv: pattern, grain: mm} = surface.geometry.attributes
  const columns = [], column = new Uint32Array(n), rolled = []
  const end = k => index[nextCorner(k)]
  for (let l=0; l<paths.length; l++) {
    const path = paths[l], length = path.length
    const choices = Array.from(path,(k,edge) => {
      const choice = typeof hem === 'function' ? hem({a:index[k], b:end(k), loop:l, edge}) : hem
      if (typeof choice !== 'boolean') checkSize(choice,'hem radius')
      return choice
    })
    rolled.push(Uint8Array.from(choices,Boolean))
    for (let j=0; j<length; j++) {
      const i = (j+length-1)%length, incoming = path[i], outgoing = path[j]
      const previous = index[incoming], next = end(outgoing)
      // At a change of finish, taper the larger roll over the adjoining edge.
      const left = choices[i], right = choices[j]
      const rounded = !!(left || right)
      function add(id,k) {
        const slope = continuation(rest,index,k,previous,id,next,pattern.array,mm.array)
        column[id] = columns.length
        columns.push({id,previous,next,left,right,rounded,slope})
      }
      add(index[outgoing],outgoing)
      // Seams share positions but keep a separate strip of artwork on each side.
      if (end(incoming) !== index[outgoing]) add(end(incoming),incoming)
    }
  }

  const edges = []
  for (const path of paths) for (const k of path) {
    const a = index[k], b = end(k)
    edges.push({a,b,left:column[a],right:column[b],triangle:Math.floor(k/3)})
  }
  const layout=skinLayout(surface.geometry,n,segments,columns,edges,{metric:true})
  const {geometry,normal,uv,grain,warp,radius,source,size}=layout
  const shellRadius=layout.attribute('shellRadius',1)
  const row=(v,s)=>layout.row(column[v],s)
  function rim(loop,edge,step = segments/2,atEnd = false) {
    const k = paths[loop]?.[edge]
    if (k == null || !Number.isInteger(step) || step < 0 || step > segments)
      throw new RangeError('Unknown rim location')
    return row(atEnd ? end(k) : index[k],step)
  }

  function rimAnchor(loop,edge,amount=.5) {
    const k = paths[loop]?.[edge]
    if(k == null || !Number.isFinite(amount) || amount<0 || amount>1)
      throw new RangeError('Invalid rim anchor')
    let offset=edge
    for(let l=0;l<loop;l++)offset+=paths[l].length
    const weights=[0,0,0]
    weights[k%3]=1-amount
    weights[nextCorner(k)%3]=amount
    return {triangle:Math.floor(k/3),weights,skin:{
      triangle:layout.wallFace(offset,segments/2),weights:[1-amount,0,amount]
    }}
  }

  let gauge, disposed = false
  function dimensions(next) {
    const scalar = typeof next === 'number'
    if (scalar && gauge === next) return
    if (scalar) checkSize(next,'thicknessMM')
    else {
      if (next?.length !== n) throw new RangeError('Expected thicknessMM per source vertex')
      for (let i=0; i<n; i++) checkSize(next[i],'thicknessMM')
    }
    gauge = next
    if (scalar) radius.fill(.0005*next)
    else for (let i=0; i<n; i++) radius[i] = .0005*next[i]
    const roll = (choice,h) => choice === true ? h*1.5 : choice*.001
    for (const {id,rounded,left,right} of columns) if (rounded)
      radius[id] = Math.max(roll(left,radius[id]),roll(right,radius[id]))
    for (const group of joins) {
      let h = 0
      for (const i of group) h = Math.max(h,radius[i])
      for (const i of group) radius[i] = h
    }
    for (const {id,rounded,slope} of columns) for (let s=1; s<segments; s++) {
      const k = row(id,s)*2, t = Math.min(s,segments-s)/segments
      const length = t*(rounded ? Math.PI : 2)*radius[id]
      uv[k] = uv[2*id] + slope[0]*length
      uv[k+1] = uv[2*id+1] + slope[1]*length
      grain[k] = grain[2*id] + slope[2]*length
      grain[k+1] = grain[2*id+1] + slope[3]*length
    }
    for (let i=0; i<size; i++) shellRadius[i] = radius[source[i]]
    geometry.attributes.shellRadius.needsUpdate = true
    geometry.attributes.uv.needsUpdate = geometry.attributes.grain.needsUpdate = true
  }

  const centre=new Vector3(), up=new Vector3(), before=new Vector3(), axis=new Vector3()
  const joined = joins.length ? new Float32Array(3*n) : null
  function update(pose = surface.geometry, thickness = gauge) {
    if (disposed) throw new Error('Disposed fabric construction')
    const attrs = pose.attributes
    if (attrs?.position?.count !== n || attrs.normal?.count !== n || attrs.warp?.count !== n)
      throw new TypeError('Expected a matching sampled fabric geometry')
    dimensions(thickness)
    const p = joined ?? attrs.position.array
    normal.set(attrs.normal.array)
    warp.set(attrs.warp.array)
    // Split UV vertices may have different incident face normals or move
    // independently under contact. Keep the physical seam closed each pose.
    if (joined) {
      p.set(attrs.position.array)
      for (const group of joins) {
        centre.set(0,0,0)
        up.set(0,0,0)
        for (const i of group) {
          centre.add(before.fromArray(p,3*i))
          up.add(before.fromArray(normal,3*i))
        }
        centre.divideScalar(group.length)
        up.normalize()
        for (const i of group) {
          centre.toArray(p,3*i)
          up.toArray(normal,3*i)
          axis.fromArray(warp,4*i).projectOnPlane(up).normalize().toArray(warp,4*i)
        }
      }
    }
    warp.copyWithin(4*n,0,4*n)
    layout.extrude(p,normal)
    layout.shade(normal)
    geometry.computeBoundingSphere()
    return geometry
  }
  update(surface.geometry,thicknessMM)
  // The source face remains stable under motion, including a picked arc.
  function sourceFace(triangle) {
    const wall = triangle - 2*index.length/3
    return wall<0 ? Math.floor(triangle/2) : edges[Math.floor(wall/2)%edges.length].triangle
  }
  return {geometry, loops, paths, rolled, radius, source, rim, rimAnchor, segments, update, sourceFace, dispose() {
    if (disposed) return
    disposed = true
    geometry.dispose()
    if (surface !== input) surface.dispose()
  }}
}
