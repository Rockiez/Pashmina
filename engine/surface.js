import { BufferAttribute, BufferGeometry, DynamicDrawUsage } from 'three/webgpu'
import { createFabricMesh } from './geometry.js'
import { warpField } from './tangents.js'
import { contactField } from './contact.js'

// A renderable pose is independent of the camera, material, lights and clock.
// CPU users can use this object headlessly. The viewer consumes the same
// buffers for drawing, shadow projection, picking and focus anchors.
export function createFabricSurface(source, initialMotion = null) {
  const mesh = createFabricMesh(source), rest = mesh.positions
  const positions = rest.slice(), pending = rest.slice(), normals = new Float32Array(rest.length)
  const geometry = new BufferGeometry()
  const dynamic = array => new BufferAttribute(array, 3).setUsage(DynamicDrawUsage)
  geometry.setIndex(new BufferAttribute(mesh.indices, 1))
  geometry.setAttribute('position', dynamic(positions))
  geometry.setAttribute('normal', dynamic(normals))
  geometry.setAttribute('grain', new BufferAttribute(mesh.grain, 2))
  geometry.setAttribute('uv', new BufferAttribute(mesh.uv, 2))
  const warp = new BufferAttribute(new Float32Array(rest.length/3*4),4).setUsage(DynamicDrawUsage)
  const updateWarp = warpField(mesh, warp.array)
  geometry.setAttribute('warp', warp)
  const contact = contactField(mesh, positions)
  geometry.computeBoundingSphere()
  const restBounds = geometry.boundingSphere.clone()
  let motion, disposed = false, time = 0

  function evaluate(next, seconds) {
    if (disposed) throw new Error('Disposed fabric surface')
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('Time must be non-negative and finite')
    const length = next?.duration
    const t = !length ? seconds : next.loop === false ? Math.min(seconds, length) : seconds % length
    if (next) {
      pending.fill(NaN)
      next.sample(t, rest, pending)
      for (let i = 0; i < pending.length; i++) if (!Number.isFinite(pending[i]))
        throw new RangeError('Motion must write every coordinate, missing or invalid at ' + i)
    } else pending.set(rest)
    positions.set(pending)
    time = t
  }

  function update(dt) {
    geometry.computeVertexNormals()
    if (contact.active) {
      contact.apply(normals, dt)
      geometry.computeVertexNormals()
    }
    updateWarp(positions, normals)
    warp.needsUpdate = true
    geometry.attributes.position.needsUpdate = true
    geometry.computeBoundingSphere()
    return positions
  }

  function setMotion(next = null) {
    if (next != null) {
      if (typeof next.sample !== 'function') throw new TypeError('Motion must supply sample(seconds, rest, out)')
      if (next.vertexCount != null && next.vertexCount !== positions.length/3)
        throw new RangeError('Motion vertex count mismatch')
      if (next.duration != null && (!Number.isFinite(next.duration) || next.duration <= 0))
        throw new RangeError('Motion duration must be positive')
      next.assertMesh?.(mesh)
    }
    evaluate(next, 0)
    motion = next
    contact.clear()
    update(0)
  }
  setMotion(initialMotion)

  return {
    geometry, positions, normals, restBounds, setMotion,
    get reference() { return rest },
    get vertexCount() { return positions.length/3 },
    get triangleCount() { return mesh.indices.length/3 },
    get motion() { return motion },
    get time() { return time },
    get touched() { return contact.active },
    sample(seconds, dt = 0) {
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid recovery interval')
      evaluate(motion, seconds)
      return update(dt)
    },
    pick: contact.pick, point: contact.point, press: contact.press,
    dispose() {
      if (disposed) return
      disposed = true
      geometry.dispose()
      contact.clear()
    }
  }
}
