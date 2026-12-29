import {
  BufferAttribute, Color, DataTexture, FloatType, InstancedBufferAttribute,
  InstancedBufferGeometry, LineBasicNodeMaterial, LineSegments, Vector2, Vector3
} from 'three/webgpu'
import {
  Fn, attribute, cameraProjectionMatrix, dot, float, ivec2, positionGeometry, smoothstep,
  positionView, screenSize, texture, uniform, varyingProperty, vec3, vec4
} from 'three/tsl'
import { weights } from './optics/curve.js'

// Sample rest area, not vertex count. UV seams remain distinct and a
// triangle never changes just because two surfaces pass close together.
function roots(geometry, surface, count) {
  const p = surface.reference, idx = surface.geometry.index.array
  const mm = surface.geometry.attributes.grain.array
  const cdf = new Float64Array(idx.length/3)
  const a = new Vector3(), b = new Vector3(), c = new Vector3()
  let total = 0
  for (let i = 0; i < idx.length; i+=3) {
    a.fromArray(p, 3*idx[i])
    b.fromArray(p, 3*idx[i+1]).sub(a)
    c.fromArray(p, 3*idx[i+2]).sub(a)
    cdf[i/3] = total += b.cross(c).length()
  }
  let seed = 80309
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  function add(name) {
    const attr = new InstancedBufferAttribute(new Float32Array(4*count), 4)
    geometry.setAttribute(name, attr)
    return attr
  }
  const joints = add('joints'), binding = add('attachment'), grain = add('grainFrame')
  for (let i = 0; i < count; i++) {
    let lo = 0, hi = cdf.length-1
    const f = rand()*total
    while (lo < hi) {
      const m = (lo+hi) >>> 1
      if (f < cdf[m]) hi = m
      else lo = m+1
    }
    const u = idx[3*lo], v = idx[3*lo+1], w = idx[3*lo+2]
    const s = Math.sqrt(rand()), r = rand()
    joints.setXYZW(i, u,v,w, rand()<.5 ? 1 : -1)
    binding.setXYZW(i, s*(1-r),s*r, .00048 + .0028*rand()**2, 6.2831853*rand())
    const du = mm[2*v]-mm[2*u], dv = mm[2*v+1]-mm[2*u+1]
    const eu = mm[2*w]-mm[2*u], ev = mm[2*w+1]-mm[2*u+1]
    const det = du*ev - dv*eu
    if (Math.abs(det) < 1e-12) grain.setXYZW(i, 1,0,0,1)
    else grain.setXYZW(i, ev/det, -dv/det, -eu/det, du/det)
  }
}

export function createPile(surface, key, rim, fill, skin, style = {}) {
  const g = new InstancedBufferGeometry(), steps = 5
  const points = new BufferAttribute(new Float32Array(3*(steps+1)),3)
  const index = []
  for (let i=0; i<=steps; i++) {
    points.setXYZ(i, ...weights(i/steps))
    if (i) index.push(i-1,i)
  }
  g.setAttribute('position',points)
  g.setIndex(index)
  const count = 24000
  roots(g,surface,count)
  const width = 512, rootsPerFace = surface.vertexCount
  const knots = rootsPerFace * (skin ? 2 : 1), rows = Math.ceil(knots/width)
  const data = new Float32Array(4*width*rows)
  const atlas = new DataTexture(data,width,rows,undefined,FloatType)
  const map = texture(atlas)
  const m = new LineBasicNodeMaterial({transparent:true,depthWrite:false})
  const strength = uniform(1), phase = uniform(0), direction = uniform(new Vector2(1,0))
  const tint = uniform(new Color())
  const stage = varyingProperty('vec4','vPile')
  const unit = a => a.mul(dot(a,a).max(1e-20).inverseSqrt())
  m.positionNode = Fn(() => {
    function vertex(id) {
      const row = id.div(width).floor()
      return map.load(ivec2(id.sub(row.mul(width)),row)).xyz
    }
    const joints = attribute('joints','vec4'), bind = attribute('attachment','vec4')
    const frame = attribute('grainFrame','vec4')
    // Read the actual cap, including its changing gauge and the rolled edge.
    const binding = skin ? joints.xyz.add(joints.w.lessThan(0).select(rootsPerFace,0)) : joints.xyz
    const a = vertex(binding.x), b = vertex(binding.y), c = vertex(binding.z)
    const x = b.sub(a), y = c.sub(a)
    const root = a.add(x.mul(bind.x)).add(y.mul(bind.y))
    const up = unit(x.cross(y)).mul(joints.w)
    const coeff = frame.xy.mul(direction.x).add(frame.zw.mul(direction.y))
    const axis = unit(x.mul(coeff.x).add(y.mul(coeff.y)))
    const across = up.cross(axis)
    const t = dot(positionGeometry,vec3(1/3,2/3,1)).saturate()
    const arc = positionGeometry.x.add(positionGeometry.y)
    const seed = bind.w, lean = seed.cos().mul(.48).add(.3)
    const flow = dot(root, vec3(17,24,9)).add(phase.mul(3))
    const gust = flow.sin().mul(.16).add(phase.mul(7).add(seed).sin().mul(.08))
    const reach = bind.z.mul(strength.mul(.72).add(.28))
    const lift = lean.abs().mul(.47).add(.16).add(arc.mul(.22)).add(gust.mul(t))
    const turn = seed.sin().mul(.6).add(arc.mul(lean)).add(gust.mul(t))
    const along = axis.mul(seed.sin().greaterThan(.67).select(-1,1))
    const bent = unit(along.add(across.mul(turn)).add(up.mul(lift)))
    stage.assign(vec4(up,t))
    const tip=root.add(bent.mul(reach).mul(t))
    return style.origin?tip.sub(style.origin):tip
  })()
  // MSAA may interpolate at the pixel centre outside a short segment.
  // Bound the interpolated taper here as well as at its two vertices.
  const n = stage.xyz.clamp(-1,1), t = stage.w.saturate()
  const l = dot(n,key.axis).abs().mul(key.power).mul(key.fibreVisibility())
  const r = dot(n,rim.axis).abs().mul(rim.power).mul(rim.fibreVisibility())
  const energy = l.mul(.72).add(r.mul(.66)).add(fill)
  const direct=tint.mul(energy).mul(t.mul(.47).add(.84))
  m.colorNode=style.scatter?style.scatter(direct,tint):direct
  const diameter = screenSize.y.mul(cameraProjectionMatrix.element(1).y).mul(style.width??.000055)
    .div(positionView.z.negate().max(.001))
  m.opacityNode = diameter.min(.4).mul(smoothstep(.025,.105,diameter)).mul(strength).mul(float(1).sub(t.mul(t))).mul(t.mul(4).min(1))
  const lines = new LineSegments(g,m)
  lines.frustumCulled = false
  function update(pose, seconds, period) {
    phase.value = 2*Math.PI*seconds/(period || 12)
    const coords = skin ? skin.geometry.attributes.position.array : pose
    for (let i=0,j=0; i<knots*3; i+=3,j+=4) {
      data[j] = coords[i]; data[j+1] = coords[i+1]; data[j+2] = coords[i+2]
    }
    atlas.needsUpdate = true
  }
  function set(p) {
    strength.value = p.fuzz
    direction.value.set(Math.cos(p.angle), Math.sin(p.angle))
    tint.value.set(p.color).lerp(new Color(p.weft),.45).lerp(new Color(1,.9,.82),.19)
    g.instanceCount = Math.round(count * p.fuzz)
    lines.visible = p.fuzz >= .1
  }
  function dispose() { atlas.dispose(); m.dispose(); g.dispose() }
  return {lines, set, update, dispose}
}
