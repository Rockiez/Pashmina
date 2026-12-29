import { strandGeometry, bindStrands } from './strand.js'
import {
  BufferAttribute, Color, LineBasicNodeMaterial,
  LineSegments, Vector3
} from 'three/webgpu'
import {
  attribute, cameraPosition, cameraProjectionMatrix, dot, mix, modelWorldMatrix,
  positionView, positionWorld, screenSize, uniform, vec4
} from 'three/tsl'
import { nextCorner, traceBoundaries } from './boundaries.js'

const steps = 8, tau = 2 * Math.PI

// Each connected selection has its own arc-length coordinate. In particular,
// an edge split into many short triangles gets no extra knots. Rotate past a
// gap first so a run crossing the loop's origin remains one piece.
function runs(surface, {loops, paths}, boundary, select, construction) {
  const rest = surface.reference, idx = surface.geometry.index.array
  const a = new Vector3(), b = new Vector3()
  const result = []
  loops.forEach((vertices, loop) => {
    if (boundary != null && loop !== boundary) return
    const edges = Array.from(vertices, (v, edge) => {
      // Follow the actual triangle even at a welded UV discontinuity,
      // where the next outgoing edge may refer to a different vertex ID.
      const corner = nextCorner(paths[loop][edge]), w = idx[corner]
      if (select && !select({ a: v, b: w, loop, edge })) return null
      const length = a.fromArray(rest, 3*v).distanceTo(b.fromArray(rest, 3*w))
      return { a: v, b: w, c: idx[nextCorner(corner)], length, start: 0,
        from: construction ? construction.rim(loop, edge) : v,
        to: construction ? construction.rim(loop, (edge+1)%vertices.length) : w }
    })
    const start = edges.indexOf(null) + 1
    let run
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[(start+i) % edges.length]
      if (!edge) { run = null; continue }
      if (!run) { run = { edges: [], length: 0 }; result.push(run) }
      edge.start = run.length
      run.length += edge.length
      run.edges.push(edge)
    }
  })
  return result
}

function groom(surface, paths, length, spacing, strands) {
  let seed = 391
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  const signed = () => 2*rand()-1
  const grain = surface.geometry.attributes.grain.array
  const knots = []
  for (const path of paths) {
    const count = Math.max(1, Math.round(path.length / spacing))
    if ((knots.length + count) * strands * (steps+1) > 0xffffffff)
      throw new RangeError('Too many fringe vertices for indexed geometry')
    const pitch = path.length / count, phase = tau * rand()
    let k = 0
    for (let i=0; i<count; i++) {
      const fill = .53 + .43*rand()
      const wave = phase + tau * Math.max(1, Math.round(path.length/.53)) * (i+.5)/count + .11*signed()
      const size = length * (1 + .09*Math.sin(2*wave) + .12*signed())
      const knot = {
        phase:wave, lean: .14*Math.cos(wave) + .11*signed(), arch: .14*signed(),
        bend: .15*signed(), twist: .13*signed(), threads: []
      }
      for (let j=0; j<strands; j++) {
        const offset = ((j + .15 + .7*rand())/strands - .5)*fill
        const dist = (i + .5 + offset) * pitch
        while (k+1 < path.edges.length && dist >= path.edges[k+1].start) k++
        const edge = path.edges[k], u = (dist-edge.start)/edge.length
        const a = 2*edge.a, b = 2*edge.b
        const stray = rand() < .13, spread = stray ? .5 : .17
        const reach = size * (1 + (stray ? .22 : .07)*signed())
        knot.threads.push({
          edge, u, step: reach/steps,
          grain: Math.atan2(grain[b+1]-grain[a+1], grain[b]-grain[a]),
          gather: -offset*Math.min(1.25, (stray ? 1.1 : 3.8)*pitch/reach),
          side: spread*signed(), lift: spread*signed(), crimp: .075*signed(),
          shade: .68+.29*rand(), width: (stray ? .34 : .64)+.32*rand()
        })
      }
      knots.push(knot)
    }
  }
  return knots
}

// Project a cylinder onto each source using its deformed axis. Even the
// free tips see the cloth's shadow at their own positions.
function finish(key, rim, fill) {
  const material = new LineBasicNodeMaterial({ transparent: true, depthWrite: false })
  const warp = uniform(new Color()), weft = uniform(new Color()), angle = uniform(0)
  const rough = uniform(1), sheen = uniform(.5)
  const profile = attribute('fringeProfile','vec4')
  const t = profile.x.saturate(), width = profile.z.saturate()
  const ratio = profile.w.sub(angle).cos()
  const dye = mix(warp, weft, ratio.mul(ratio)).mul(profile.y.saturate())
  const axis = modelWorldMatrix.mul(vec4(attribute('fringeAxis','vec3'),0)).xyz
  const tangent = axis.mul(dot(axis,axis).max(1e-12).inverseSqrt())
  const v = cameraPosition.sub(positionWorld).normalize()
  function response(lamp) {
    const along = dot(tangent, lamp.axis)
    const projected = along.mul(along).oneMinus().max(0).sqrt()
    const h = lamp.axis.add(v)
    const tilt = dot(tangent,h).mul(dot(h,h).max(1e-6).inverseSqrt())
    const gloss = tilt.mul(tilt).div(rough).negate().exp().mul(sheen)
    return projected.mul(gloss.add(.62)).mul(lamp.power).mul(lamp.fibreVisibility())
  }
  material.colorNode = dye.mul(response(key).add(response(rim)).add(fill)).mul(t.mul(.25).add(.82))
  // Each hardware line stands for a loose bundle. Preserve the original
  // 0.475 mm maximum diameter independently of the loom's thread spacing.
  const pixels = screenSize.y.mul(cameraProjectionMatrix.element(1).y).mul(.000475/2)
    .div(positionView.z.negate().max(.0001))
  material.opacityNode = pixels.mul(width).min(1).mul(width).mul(t.mul(t).mul(t).oneMinus())
  function set(p) {
    warp.value.set(p.color)
    weft.value.set(p.weft)
    angle.value = p.angle
    rough.value = .015 + .39*p.roughness*p.roughness
    sheen.value = .27*p.sheen
  }
  return { material, set }
}

// The curve builder has no dependency on the light rig or the scene clock.
// Pose coordinates are metres. Length and spacing are nominal millimetres.
export function createFringeCurves(surface, options = {}, construction) {
  if (options !== true && (!options || typeof options !== 'object' || Array.isArray(options)))
    throw new TypeError('Expected fringe options')
  const { lengthMM = 37, spacingMM = 5, strands = 4, wind = 1, fall = 1, boundary, select } = options
  for (const [name, value] of Object.entries({lengthMM, spacingMM, wind, fall})) {
    if (!Number.isFinite(value) || value < 0 || (value === 0 && (name === 'lengthMM' || name === 'spacingMM')))
      throw new RangeError('Invalid fringe ' + name)
  }
  if (!Number.isSafeInteger(strands) || strands < 1) throw new RangeError('Expected positive fringe strands')
  const topology = construction ?? traceBoundaries(surface, false)
  if (boundary != null && (!Number.isInteger(boundary) || boundary < 0 || boundary >= topology.loops.length))
    throw new RangeError('Unknown fringe boundary')
  if (select != null && typeof select !== 'function') throw new TypeError('Fringe select must be a function')
  const paths = runs(surface, topology, boundary, select, construction)
  const knots = groom(surface, paths, lengthMM*.001, spacingMM*.001, strands)
  const count = knots.length*strands, vertices = count*(steps+1)
  const geometry=strandGeometry(count,steps,true)
  const profile=new BufferAttribute(new Float32Array(vertices*4),4)
  let v=0
  for(const knot of knots)for(const thread of knot.threads){
    thread.fall=fall*thread.step*steps*14
    for(let j=0;j<=steps;j++,v++)profile.setXYZW(v,j/steps,thread.shade,thread.width,thread.grain)
  }
  geometry.setAttribute('fringeProfile',profile)

  const origin = new Vector3(), along = new Vector3(), normal = new Vector3(), outward = new Vector3()
  const start = new Vector3(), end = new Vector3(), point = new Vector3(), temp = new Vector3()
  const down = new Vector3(0,-1,0)
  function frame(p, edge) {
    origin.fromArray(p, 3*edge.a)
    along.fromArray(p, 3*edge.b).sub(origin).normalize()
    normal.crossVectors(along, temp.fromArray(p, 3*edge.c).sub(origin)).normalize()
    outward.crossVectors(along,normal)
  }
  const anchor={root:point,outward,along,normal}
  let p,roots,current
  const integrate=bindStrands(geometry,knots,steps,(_group,thread)=>{
    const {edge}=thread
    if(current!==edge){
      current=edge
      frame(p,edge)
      if(!normal.lengthSq())frame(surface.reference,edge)
      start.fromArray(roots,3*edge.from)
      end.fromArray(roots,3*edge.to)
    }
    point.lerpVectors(start,end,thread.u)
    return anchor
  },{sway:.22,rise:.19,trail:.11,flick:.11})
  function update(pose, seconds=0, period=12) {
    p=pose
    current=null
    roots=construction?construction.geometry.attributes.position.array:pose
    const cycle=period||12
    integrate(tau*((seconds%cycle)/cycle),wind,down)
  }
  update(surface.positions, surface.time, surface.motion?.duration)
  return {geometry, count, update, dispose() { geometry.dispose() }}
}

export function createFringe(surface, key, rim, fill, options, construction) {
  const curves = createFringeCurves(surface, options, construction)
  const { material, set } = finish(key, rim, fill)
  const lines = new LineSegments(curves.geometry, material)
  lines.frustumCulled = false
  lines.visible = curves.count > 0
  return {lines, count: curves.count, set, update: curves.update,
    dispose() { curves.dispose(); material.dispose() } }
}
