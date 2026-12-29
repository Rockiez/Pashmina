import { drawCrossings } from './optics/crossings.js'
import {
  Color, DoubleSide, HalfFloatType, Mesh, MeshBasicNodeMaterial, NearestFilter,
  OrthographicCamera, RenderTarget, Scene, Vector3
} from 'three/webgpu'
import {
  Fn, If, Loop, array, cameraViewMatrix, dot, float, ivec2, mix, positionWorld, screenCoordinate,
  smoothstep, texture, uniform, vec2, vec3, vec4
} from 'three/tsl'

export function lighting(input = {}) {
  function axis(value) {
    if (!value || value.length !== 3 || !Array.from(value).every(Number.isFinite) || Math.hypot(...value) < 1e-6)
      throw new TypeError('A light needs a nonzero direction')
    return new Vector3(...value).normalize()
  }
  function scale(value) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError('Expected non-negative illumination')
    return value
  }
  return {
    key: axis(input.key ?? [-.76, .72, .61]),
    rim: axis(input.rim ?? [.56, .38, -.92]),
    keyPower: scale(input.keyPower ?? 1.32),
    rimPower: scale(input.rimPower ?? 1.56),
    fill: scale(input.fill ?? .22)
  }
}

// One centred, deformed sheet per material crossing. For an opaque closed
// shell the caller still projects the moving mid-surface just once.
// Each peel stores the blocker's own linear RGB transmission and its signed
// height divided by span (|h| <= 1/2.13). Opaque black clears alpha to 1,
// so zero is a valid height even for a completely opaque blocker.
export function softBox(size, maxBlockers = 3) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('Invalid shadow map size')
  if (!Number.isInteger(maxBlockers) || maxBlockers < 1 || maxBlockers > 4)
    throw new RangeError('Expected one to four light blockers')
  const scene = new Scene()
  scene.background = new Color(0)
  const eye = new OrthographicCamera()
  const axis = uniform(new Vector3()), right = uniform(new Vector3()), up = uniform(new Vector3())
  const power = uniform(1), center = uniform(new Vector3()), span = uniform(1)
  const relative = positionWorld.sub(center).div(span)
  const height = dot(relative, axis)
  const st = vec2(dot(relative, right), dot(relative, up).negate()).add(.5)
  const targets = Array.from({ length: maxBlockers }, (_, i) => {
    const target = new RenderTarget(size, size, {
      type: HalfFloatType, generateMipmaps: false, minFilter: NearestFilter, magFilter: NearestFilter
    })
    target.texture.name = 'Textile light crossing ' + (i + 1)
    return target
  })
  const maps = targets.map(target => texture(target.texture))
  const passes = maps.map(() => new MeshBasicNodeMaterial({side: DoubleSide}))
  let proxy
  // Half floats can round either way, including truncation in an attachment.
  // Make the rejection margin depend on |height|: a fixed worst-case epsilon
  // merges separate sheets near the centre where the map is most precise.
  const quantization = h => h.abs().mul(1 / 1024).add(1e-6)
  function setTransmission(through) {
    passes.forEach((pass, i) => {
      pass.fragmentNode = Fn(() => {
        // Resolve all implicit LODs before the first non-uniform discard.
        const rgb = through.toVar()
        if (i) {
          const front = maps[i - 1].load(ivec2(screenCoordinate)).a
          front.greaterThan(.5).or(height.greaterThanEqual(front.sub(quantization(front)))).discard()
        }
        return vec4(rgb, height)
      })()
      pass.needsUpdate = true
    })
  }
  setTransmission(vec3(0))

  function set(direction, intensity) {
    axis.value.copy(direction)
    power.value = intensity
    eye.up.set(0, 1, 0)
    if (Math.abs(direction.y) > .998) eye.up.set(0, 0, 1)
    eye.position.copy(direction)
    eye.lookAt(0, 0, 0)
    right.value.set(1, 0, 0).applyQuaternion(eye.quaternion)
    up.value.set(0, 1, 0).applyQuaternion(eye.quaternion)
  }

  // Compare at the centre of the sampled texel on the actual receiving
  // triangle. The signed plane distance avoids 1/dot(n,l) at grazing angles.
  function receiver(halfThickness) {
    const area = relative.dFdx().cross(relative.dFdy())
    // Materialize the derivatives before any per-texel visibility branch.
    const normal = area.mul(dot(area, area).max(1e-30).inverseSqrt()).toVar()
    const nl = dot(normal, axis)
    const tilt = vec2(dot(normal, right), dot(normal, up).negate()).mul(nl.sign())
    const bias = float(halfThickness).div(span).add(quantization(height))
    return (offset) => {
      const pixel = st.add(offset).mul(size).floor().clamp(0, size - 1)
      const correction = dot(pixel.add(.5).div(size).sub(st), tilt)
      const distance = h => h.sub(height).mul(nl.abs()).add(correction).sub(bias)
      return { xy: ivec2(pixel), distance }
    }
  }

  // Diagnostic: number of crossings strictly between receiver and source
  // along the central light ray. A later peel cannot be the shell exit.
  function blockerCount(halfThickness = 0) {
    return Fn(() => {
      const ray = receiver(halfThickness)(vec2(0))
      let count = float(0)
      for (const map of maps) {
        const h = map.load(ray.xy).a
        count = count.add(h.lessThan(.5).and(ray.distance(h).greaterThan(0)).select(1, 0))
      }
      return count
    })()
  }

  function integrate(halfThickness, opaque) {
    return Fn(() => {
      const ray = receiver(halfThickness)
      const probe = offset => {
        const { xy, distance } = ray(offset)
        const h = maps[0].load(xy).a
        return h.lessThan(.5).select(distance(h).max(0), 0)
      }
      // Search both sides of the silhouette for a finite soft-box footprint.
      let separation = probe(vec2(0))
      for (const [x,y] of [[-1,0],[1,0],[0,-1],[0,1]])
        separation = separation.add(probe(vec2(x,y).mul(.014)))
      const count = 12
      const radius = smoothstep(.001, .26, separation.mul(.2)).mul(.029).add(2.4 / size).toVar()
      const sum = vec3(0).toVar()
      const disk = array(Array.from({length: count}, (_, i) => {
        const theta = i * 2.39996323, r = Math.sqrt((i + .5) / count)
        return vec2(Math.cos(theta)*r, Math.sin(theta)*r)
      })).toVar()
      Loop(count, ({ i }) => {
        const { xy, distance } = ray(disk.element(i).mul(radius))
        const beam = vec3(1).toVar()
        // Multiply along the same ray before averaging over the light.
        // Filtering depth or multiplying separate means leaks through holes.
        // Once a hit is behind the receiver, so is every later crossing.
        function cross(j) {
          const hit = maps[j].load(xy)
          const mask = hit.a.lessThan(.5).select(smoothstep(0, 1 / size, distance(hit.a)), 0)
          beam.mulAssign(mix(vec3(1), opaque ? vec3(0) : hit.rgb, mask))
          if (!opaque && j + 1 < maps.length) If(mask.greaterThan(0), () => cross(j + 1))
        }
        cross(0)
        sum.addAssign(beam)
      })
      return sum.div(count)
    })()
  }

  function fibreVisibility() {
    // Lines have no stable receiver-plane derivative. The conservative
    // depth bias also prevents the root from seeing the sheet as a blocker.
    const xy = ivec2(st.mul(size).floor().clamp(0, size - 1))
    let beam = vec3(1)
    for (const map of maps) {
      const hit = map.load(xy)
      const mask = hit.a.lessThan(.5).select(smoothstep(.001, .006, hit.a.sub(height)), 0)
      beam = beam.mul(mix(vec3(1), hit.rgb, mask))
    }
    return dot(beam, vec3(.2126,.7152,.0722))
  }

  function render(renderer, geometry, bounds) {
    if (!proxy) {
      proxy = new Mesh(geometry, passes[0])
      proxy.frustumCulled = false
      scene.add(proxy)
    }
    proxy.geometry = geometry
    const d = Math.max(1e-6, 2.13 * bounds.radius)
    center.value.copy(bounds.center)
    span.value = d
    eye.left = eye.bottom = -d/2
    eye.right = eye.top = d/2
    eye.near = d*.45
    eye.far = d*1.55
    eye.position.copy(axis.value).multiplyScalar(d).add(bounds.center)
    eye.updateProjectionMatrix()
    drawCrossings(renderer,scene,eye,proxy,passes,targets)
  }
  return {
    set, setTransmission, render, axis, power, fibreVisibility, relative, targets, blockerCount,
    visibility: (halfThickness = 0) => integrate(halfThickness, true).x,
    transmittance: (halfThickness = 0) => integrate(halfThickness, false),
    direction: cameraViewMatrix.mul(vec4(axis, 0)).xyz,
    dispose() {
      for (const pass of passes) pass.dispose()
      for (const target of targets) target.dispose()
    }
  }
}
