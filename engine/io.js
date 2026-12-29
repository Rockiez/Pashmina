import { AnimationMixer, LoadingManager, LoopOnce, ShapeUtils, Vector2, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

function checkScale(unitScale) {
  if (!Number.isFinite(unitScale) || unitScale <= 0)
    throw new RangeError('unitScale must be a positive number of metres per model unit')
}

function finish(positions, indices, uv) {
  if (!indices.length) throw new Error('The model contains no triangle faces')
  const mesh = {positions, indices:Uint32Array.from(indices)}
  if (uv) mesh.uv = Float32Array.from(uv)
  if (!positions.every(Number.isFinite) || (mesh.uv && !mesh.uv.every(Number.isFinite)))
    throw new RangeError('Model positions and UVs must be finite Float32 values')
  return mesh
}

// Project onto the dominant plane of the Newell normal. Earcut handles
// concave outlines, but always emits CCW faces, so restore the OBJ winding.
function triangulate(face, positions, indices, line) {
  if (face.length === 3) {
    indices.push(...face)
    return
  }
  const n = [0,0,0]
  for (let i = 0; i < face.length; i++) {
    const a = 3*face[i], b = 3*face[(i+1) % face.length]
    for (let k = 0; k < 3; k++) {
      const u = (k+1) % 3, v = (k+2) % 3
      n[k] += (positions[a+u] - positions[b+u]) * (positions[a+v] + positions[b+v])
    }
  }
  const axis = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)))
  const u = (axis+1) % 3, v = (axis+2) % 3
  const polygon = face.map(i => new Vector2(positions[3*i+u], positions[3*i+v]))
  const triangles = ShapeUtils.triangulateShape(polygon, [])
  if (!n[axis] || triangles.length !== face.length - 2)
    throw new Error(`OBJ line ${line}: cannot triangulate face`)
  for (const [a,b,c] of triangles) {
    if (n[axis] < 0) indices.push(face[a],face[c],face[b])
    else indices.push(face[a],face[b],face[c])
  }
}

/** Keep a shared vertex per (position, UV) pair. Shading normals and material
 * groups do not tear the cloth. Distinct OBJ indices remain distinct at seams. */
export function parseOBJ(text, {unitScale = 1} = {}) {
  checkScale(unitScale)
  if (typeof text !== 'string') throw new TypeError('Expected OBJ text')
  const xyz = [], st = [], vertices = new Map(), positions = [], uv = [], indices = []
  let normals = 0, line = 0, hasUV = true
  function number(value) {
    const n = Number(value)
    if (!Number.isFinite(n)) throw new Error(`OBJ line ${line}: expected a finite number`)
    return n
  }
  function resolve(value, count) {
    const index = Number(value)
    const id = index < 0 ? count + index : index - 1
    if (!/^[+-]?\d+$/.test(value) || id < 0 || id >= count)
      throw new Error(`OBJ line ${line}: invalid vertex index ${value}`)
    return id
  }
  function corner(token) {
    const parts = token.split('/')
    if (parts.length > 3) throw new Error(`OBJ line ${line}: invalid face corner`)
    const p = resolve(parts[0], xyz.length / 3)
    const t = parts[1] ? resolve(parts[1], st.length / 2) : -1
    if (parts[2]) resolve(parts[2], normals)
    const key = p + '/' + t
    if (vertices.has(key)) return vertices.get(key)
    const id = vertices.size
    vertices.set(key, id)
    positions.push(xyz[3*p], xyz[3*p+1], xyz[3*p+2])
    if (t < 0) hasUV = false
    else uv.push(st[2*t], st[2*t+1])
    return id
  }
  for (const record of text.replace(/\\\r?\n/g,' ').split(/\r\n?|\n/)) {
    line++
    const [op,...fields] = record.split('#',1)[0].trim().split(/\s+/)
    if (op === 'v') {
      for (let i = 0; i < 3; i++) xyz.push(number(fields[i]) * unitScale)
    } else if (op === 'vt') {
      st.push(number(fields[0]), number(fields[1] ?? 0))
    } else if (op === 'vn') {
      for (let i = 0; i < 3; i++) number(fields[i])
      normals++
    } else if (op === 'f') {
      const face = fields.map(corner)
      if (face.length > 3 && face.at(-1) === face[0]) face.pop()
      if (face.length < 3 || new Set(face).size !== face.length)
        throw new Error(`OBJ line ${line}: invalid face`)
      triangulate(face, positions, indices, line)
    }
  }
  return {mesh:finish(Float32Array.from(positions), indices, hasUV && uv), clips:[]}
}

function bytesOf(source) {
  if (source instanceof ArrayBuffer) return source
  if (ArrayBuffer.isView(source))
    return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength)
  throw new TypeError('Expected a model ArrayBuffer')
}

const GLB = 0x46546c67

// The loader invokes plugins after reading JSON and before resolving any
// dependencies. Discard all material references, including external images.
function geometryOnly({json}) {
  if (json.buffers?.length !== 1 || json.buffers[0].uri !== undefined)
    throw new Error('GLB requires one embedded BIN buffer. External buffers are unsupported')
  if (!json.scenes?.length) throw new Error('GLB is missing its scene')
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives) {
      delete primitive.material
      if (primitive.extensions?.KHR_draco_mesh_compression)
        throw new Error('Export uncompressed GLB geometry without Draco')
    }
  }
  delete json.images
  delete json.textures
  delete json.materials
  return {name:'FabricGeometry'}
}

// Compact unused accessor entries, including the ranges outside a primitive
// when materials share one POSITION buffer. Preserve source order and UVs.
function collect(scene, parser) {
  const parts = [], indices = [], uv = []
  const groups = new Map()
  function sharedIndices(object, count) {
    const meta = parser.associations.get(object)
    const primitives = parser.json.meshes[meta.meshes].primitives
    if (primitives.length < 2) return new Int32Array(count).fill(-1)
    // Preserve material-only splits on a glTF mesh node. Never weld separate
    // instances, unrelated POSITION IDs, UV islands or different skin/morph data.
    const prim = primitives[meta.primitives], att = prim.attributes
    const key = JSON.stringify([att.POSITION, att.TEXCOORD_0, att.JOINTS_0, att.WEIGHTS_0,
      prim.targets?.map(target => target.POSITION)])
    if (!groups.has(object.parent)) groups.set(object.parent, new Map())
    const group = groups.get(object.parent)
    if (!group.has(key)) group.set(key, new Int32Array(count).fill(-1))
    return group.get(key)
  }
  let count = 0, hasUV = true
  scene.updateMatrixWorld(true)
  scene.traverse(object => {
    if (!object.isMesh) return
    if (object.isInstancedMesh) throw new Error('Expand GLB GPU instances before importing')
    const {attributes:{position,uv:tex},index} = object.geometry
    if (position?.itemSize !== 3) throw new Error('GLB requires VEC3 POSITION attributes')
    if (tex && (tex.itemSize !== 2 || tex.count !== position.count))
      throw new Error('GLB TEXCOORD_0 does not match POSITION')
    const size = index ? index.count : position.count
    if (size % 3 || (index && index.itemSize !== 1)) throw new Error('Invalid GLB triangle indices')
    const source = i => index ? index.getX(i) : i
    const remap = sharedIndices(object, position.count)
    for (let i = 0; i < size; i++) {
      const id = source(i)
      if (!Number.isInteger(id) || id < 0 || id >= position.count)
        throw new RangeError('GLB index outside POSITION accessor')
      if (remap[id] === -1) remap[id] = -2
    }
    const ids = []
    for (let id = 0; id < position.count; id++) {
      if (remap[id] !== -2) continue
      remap[id] = count++
      ids.push(id)
      if (tex) uv.push(tex.getX(id), tex.getY(id))
      else hasUV = false
    }
    const flip = object.matrixWorld.determinant() < 0
    for (let i = 0; i < size; i += 3) {
      const a = remap[source(i)], b = remap[source(i+1)], c = remap[source(i+2)]
      if (a !== b && a !== c && b !== c) indices.push(a, flip ? c : b, flip ? b : c)
    }
    parts.push({object, ids:Uint32Array.from(ids)})
  })
  return {parts, count, indices, uv:hasUV && uv}
}

function same(a,b) {
  if (a === b) return true
  if (a.length !== b?.length) return false
  for (let i=0; i<a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function overlaps(a,b) {
  return a.buffer === b.buffer && a.byteOffset < b.byteOffset + b.byteLength &&
    b.byteOffset < a.byteOffset + a.byteLength
}

/** Sample a fixed-topology GLB in scene space. Times in seconds clamp to the
 * endpoints. A caller can scrub, rewind or alternate clips in any order. */
export async function parseGLB(source, {unitScale = 1} = {}) {
  checkScale(unitScale)
  const buffer = bytesOf(source), header = new DataView(buffer)
  if (buffer.byteLength < 20 || header.getUint32(0,true) !== GLB ||
      header.getUint32(4,true) !== 2 || header.getUint32(8,true) !== buffer.byteLength)
    throw new Error('Invalid GLB 2.0 header or byte length')
  const manager = new LoadingManager()
  manager.setURLModifier(() => { throw new Error('External GLB resources are disabled') })
  const {scene,animations,parser} = await new GLTFLoader(manager).register(geometryOnly).parseAsync(buffer,'')
  if (!scene) throw new Error('GLB default scene not found')
  const {parts,count,indices,uv} = collect(scene,parser)
  const vertex = new Vector3()
  function writePositions(out) {
    let offset = 0
    for (const {object,ids} of parts) {
      for (let i = 0; i < ids.length; i++) {
        // Three applies relative morph offsets, then the current joint matrices.
        object.getVertexPosition(ids[i],vertex).applyMatrix4(object.matrixWorld)
          .multiplyScalar(unitScale).toArray(out,offset)
        offset += 3
      }
    }
    return out
  }
  const mesh = finish(writePositions(new Float32Array(count*3)), indices, uv)
  const mixer = new AnimationMixer(scene)
  let active
  const clips = animations.filter(clip => clip.tracks.length && clip.duration !== 0).map(clip => {
    if (!Number.isFinite(clip.duration) || !clip.validate()) throw new Error('Invalid GLB animation')
    const action = mixer.clipAction(clip).setLoop(LoopOnce,1)
    action.clampWhenFinished = true
    return {
      name:clip.name, duration:clip.duration, vertexCount:count, loop:false,
      assertMesh(candidate) {
        if (!same(mesh.positions,candidate.positions) || !same(mesh.indices,candidate.indices))
          throw new RangeError('GLB motion does not match mesh rest positions or topology')
      },
      sample(time,rest,out) {
        if (!Number.isFinite(time)) throw new RangeError('GLB animation time must be finite')
        if (!(rest instanceof Float32Array) || !(out instanceof Float32Array) ||
            !same(mesh.positions,rest) || out.length !== count*3)
          throw new TypeError('GLB animation requires matching rest and output Float32Arrays')
        if (overlaps(rest,out) || overlaps(mesh.positions,out))
          throw new RangeError('GLB animation output would overwrite rest positions')
        if (active !== action) {
          active?.stop() // Restore all properties omitted by the incoming clip.
          active = action.play()
        }
        action.paused = false
        mixer.setTime(Math.max(0,Math.min(time,clip.duration)))
        scene.updateMatrixWorld(true)
        return writePositions(out)
      }
    }
  })
  return {mesh, clips}
}

/** Read a local File or an unnamed Blob. Never resolve adjacent scene assets. */
export async function loadFabricModel(file, options = {}) {
  if (typeof file?.arrayBuffer !== 'function') throw new TypeError('Expected a local OBJ or GLB file')
  const name = file.name || ''
  if (name && !/\.(obj|glb)$/i.test(name)) throw new Error('Choose a local .obj or .glb file')
  const buffer = bytesOf(await file.arrayBuffer())
  const binary = name ? /\.glb$/i.test(name) :
    buffer.byteLength >= 4 && new DataView(buffer).getUint32(0,true) === GLB
  const model = binary ? await parseGLB(buffer,options) : parseOBJ(new TextDecoder().decode(buffer),options)
  if (name) model.name = name
  return model
}
