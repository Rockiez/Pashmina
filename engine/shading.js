import { behindYarns } from './optics/view-depth.js'
import {
  Color, DataTexture, DataUtils, DoubleSide, FrontSide, HalfFloatType, LinearFilter, LinearMipmapLinearFilter,
  MeshBasicNodeMaterial, RepeatWrapping, SRGBColorSpace, Vector2
} from 'three/webgpu'
import {
  attribute, cameraViewMatrix, dot, float, frontFacing, fwidth, mix, normalViewGeometry, normalWorldGeometry,
  positionView, select, smoothstep, texture, uniform, uv, vec2, vec3, vec4
} from 'three/tsl'
import { yarnAxes } from './optics/frame.js'
import { fleece, sheenTable } from './optics/sheen.js'
import { chordFloor, pathSteps, pathTable, pathWidth } from './optics/layer-stack.js'
import { fabricColors, fabricMaterial } from './textile.js'
import { repeatFor, stapleTile, weaveTile } from './atlas.js'

function pigment(ref) {
  const { data, width, height } = ref ?? {data: Uint8Array.of(255,255,255,255), width: 1, height: 1}
  if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray) ||
      !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 ||
      data.length !== width*height*4) throw new TypeError('Expected a width × height RGBA byte map')
  const tex = new DataTexture(new Uint8Array(data), width, height)
  tex.colorSpace = SRGBColorSpace
  tex.wrapS = tex.wrapT = RepeatWrapping
  tex.magFilter = LinearFilter
  tex.minFilter = LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}

// Broad volume sheen and a pair of elliptical highlights in the local yarn
// frames. Control their widths independently. Grazing fibre energy replaces
// part of the lower layer instead of a white additive halo.
function finish(n, v, warp, weft, ratio, rough, anisotropy, fuzz, sheen, table) {
  const coat = fleece(table, n, v, rough.mul(.81).add(.16))
  const w = rough.mul(rough).mul(.89).add(.095)
  const across = w.mul(anisotropy.mul(1.9).add(1))
  const along = w.mul(anisotropy.mul(-.30).add(1))
  const nv = dot(n, v).saturate()
  const volume = coat.albedo.mul(sheen).mul(fuzz).saturate()
  const gloss = sheen.mul(fuzz.mul(-.82).add(1))
  const under = volume.mul(.73).add(gloss.mul(.13)).oneMinus()
  return {
    under,
    lobe(l) {
      const h = l.add(v).div(l.add(v).length().max(1e-5))
      const z = dot(h, n).saturate()
      const x = dot(h, warp), y = dot(h, weft)
      const elliptical = (a, b) => {
        const u = a.div(along), t = b.div(across)
        const d = u.mul(u).add(t.mul(t)).div(z.mul(z).max(.02))
        return d.negate().exp().mul(smoothstep(.1, .54, z))
      }
      const spec = mix(elliptical(y,x), elliptical(x,y), ratio)
      const f = dot(h,v).saturate().oneMinus().pow(5).mul(.7).add(.047)
      const direct = spec.div(along.mul(across).add(.047)).mul(f).mul(gloss).mul(dot(n,l).saturate())
      const rim = nv.oneMinus().pow(3).mul(dot(n,l).negate().saturate()).mul(fuzz).mul(.23)
      return direct.add(coat.lobe(l).mul(volume)).add(rim)
    }
  }
}

export function createShading(key, rim, spec, closedShell = false, viewLayers = false) {
  let current = fabricMaterial(spec)
  const print = texture(pigment(current.map))
  const staples = texture(stapleTile()), table = sheenTable()
  const face = texture(weaveTile(current.weave)), back = texture(weaveTile(current.weave, true))
  const material = new MeshBasicNodeMaterial({side: closedShell ? FrontSide : DoubleSide})
  const ports = new DataTexture(new Uint16Array(4 * pathWidth), pathWidth, 1, undefined, HalfFloatType)
  ports.name = 'Textile flux (R, reverse R, T, clear)'
  ports.minFilter = ports.magFilter = LinearFilter
  const response = texture(ports)
  const warpColor = uniform(new Color()), weftColor = uniform(new Color())
  const repeat = uniform(new Vector2()), pitch = uniform(new Vector2()), rotation = uniform(new Vector2())
  const rough = uniform(0), anisotropy = uniform(0), sheen = uniform(0)
  const fuzz = uniform(0), relief = uniform(0), variation = uniform(0), fill = uniform(.22)
  const halfThickness = closedShell ? attribute('shellRadius', 'float') : float(0)

  function set(next) {
    const p = fabricMaterial(next)
    if (p.map !== current.map) {
      const nextPrint = pigment(p.map)
      print.value.dispose()
      print.value = nextPrint
    }
    if (p.weave !== current.weave) {
      face.value.dispose()
      back.value.dispose()
      face.value = weaveTile(p.weave)
      back.value = weaveTile(p.weave, true)
    }
    const {warp, weft} = fabricColors(p)
    warpColor.value.copy(warp)
    weftColor.value.copy(weft)
    pitch.value.set(...p.pitchMM)
    repeat.value.set(...repeatFor(p.weave))
    rotation.value.set(Math.cos(p.angle), Math.sin(p.angle))
    rough.value = p.roughness
    anisotropy.value = p.anisotropy
    sheen.value = p.sheen
    fuzz.value = p.fuzz
    relief.value = p.relief
    variation.value = p.variation
    const values = pathTable(p)
    for (let i = 0; i < values.length; i++) ports.image.data[i] = DataUtils.toHalfFloat(values[i])
    ports.needsUpdate = true
    current = p
  }
  set(current)

  const v = positionView.negate().normalize()
  // Closed geometry already has outward normals and mirrored handedness
  // on its reverse cap. Only a single thin triangle needs a facing flip.
  const facing = closedShell ? float(1) : select(frontFacing, float(1), float(-1))
  const side = closedShell ? attribute('skinSide', 'float') : facing
  const front = side.mul(.5).add(.5).saturate()
  const n = normalViewGeometry.mul(facing)
  const mm = attribute('grain', 'vec2')
  const rest = vec2(dot(mm, rotation), dot(mm, vec2(rotation.y.negate(), rotation.x)))
  const fallback = yarnAxes(n, rest, vec3(1,0,0))
  const tangent = attribute('warp','vec4')
  const raw = cameraViewMatrix.mul(vec4(tangent.xyz,0)).xyz
  const unit = a => a.mul(dot(a,a).max(1e-18).inverseSqrt())
  const along = unit(raw.sub(n.mul(dot(n,raw))))
  const cross = n.cross(along).mul(tangent.w.sign()).mul(facing)
  // A data-dependent select would put dFdx/dFdy inside the fallback branch.
  const useSmooth = tangent.w.abs().greaterThan(.999).select(1, 0)
  const warp = mix(fallback.warp, along.mul(rotation.x).add(cross.mul(rotation.y)), useSmooth)
  const weft = mix(fallback.weft, cross.mul(rotation.x).sub(along.mul(rotation.y)), useSmooth)
  const st = rest.div(pitch).div(repeat)
  const footprint = fwidth(rest.div(pitch))
  const fade = smoothstep(.34, 1.3, footprint.max(footprint.yx).x)
  const sample = tile => mix(tile.sample(st), tile.sample(st).level(12), fade)
  const top = sample(face), bottom = sample(back)
  const thread = mix(bottom, top, front)
  const stems = staples.sample(rest.div(42))
  const lock = staples.sample(rest.mul(vec2(.0054, .0083)).add(.173))
  const shifts = stems.xy.sub(.5).mul(.56).add(lock.xy.sub(.5).mul(.32))
  const wave = thread.xy.sub(.5).mul(relief).mul(2).add(shifts.mul(fuzz.add(.11)))
  const normal = n.add(warp.mul(wave.x)).add(weft.mul(wave.y)).normalize()
  const fibre = finish(normal, v, warp, weft, thread.z, rough, anisotropy, fuzz, sheen, table)
  const printColor = print.sample(uv())
  const ink = mix(vec3(1), printColor.rgb, printColor.a)
  const albedo = mix(weftColor, warpColor, thread.z).mul(ink)
  const weight = stems.z.sub(.5).mul(.35).add(lock.z.sub(.5).mul(.21))
  // Density and transmitted tint describe the entire crossing. They cannot
  // depend on which face the eye happens to see. This expression is reused
  // in the light cameras on the central mesh, without skinSide or warp.
  const coverage = top.a.add(bottom.a).mul(.5).sub(.79)
  const density = weight.mul(variation).add(coverage.mul(relief)).add(1).clamp(.48, 1.35)
  const dye = mix(weftColor, warpColor, top.z.add(bottom.z).mul(.5)).mul(ink).pow(.74)
  function flux(cosine) {
    const chord = cosine.mul(cosine).saturate().mul(1 - chordFloor).add(chordFloor).inverseSqrt()
    const x = density.mul(chord).mul(pathSteps).add(.5).div(pathWidth)
    return response.sample(vec2(x, .5)).level(0)
  }
  const reflected = p => albedo.mul(mix(p.g, p.r, front)).mul(fibre.under)
  // The clear population is included in T. Apply yarn colour only to
  // scattered flux, preserving Beer transmission when scattering vanishes.
  const transmitted = p => dye.mul(p.b.sub(p.a)).add(p.a)
  const projection = transmitted(flux(normalViewGeometry.z))
  key.setTransmission(projection)
  rim.setTransmission(projection)
  const shine = mix(vec3(1), albedo.max(.0001).sqrt(), float(.44).add(fuzz.mul(.36)))
  const sky = normalWorldGeometry.y.mul(facing).mul(.36).add(1)
  const opening = smoothstep(-.46, .42, dot(key.relative, vec3(-.74,.68,.06))).mul(.78).add(.46)
  const ambient = reflected(flux(float(1))).mul(fill).mul(sky).mul(vec3(.90,.94,1.03))
  function light(lamp, color) {
    const l = lamp.direction
    const cosine = dot(normal, l)
    const p = flux(dot(n, l))
    const wrap = cosine.add(.13).div(1.13).saturate()
    const bounce = reflected(p).mul(wrap)
    const through = transmitted(p).mul(cosine.negate().saturate().pow(1.4))
    const lit = bounce.add(through).add(shine.mul(fibre.lobe(l)))
    const incoming = lamp.transmittance(halfThickness)
    return lit.mul(incoming).mul(color).mul(lamp.power)
  }
  const keyLight = light(key, vec3(1,.945,.88)).mul(opening)
  const rimLight = light(rim, vec3(1,.89,.78)).mul(smoothstep(-.48,.58,rim.relative.y).mul(.79).add(.56))
  let rgb = keyLight.add(rimLight).add(ambient).mul(1.24).max(0)
  // A lamp ray and the view ray generally meet different folds. Use a
  // colour peel for the next visible fold and integrate extinction for
  // every deeper entry. Empty space leaves the direct lighting unchanged.
  let depth
  if (viewLayers) {
    const port = flux(dot(n,v))
    const first = transmitted(port)
    const rear = reflected(port).mul(fill.add(.68)).add(first.mul(fill))
    depth = behindYarns(rear,false,first.max(1e-6).log().negate(),false,.25)
    const covered = depth.straight.oneMinus()
    const forward = first.sub(port.a).mul(.32).add(port.a)
    rgb = mix(rgb,depth.tight.rgb,covered.mul(forward).saturate())
  }
  // A highlight shoulder in linear light leaves midtones unaltered.
  const excess = rgb.sub(.64).max(0)
  material.colorNode = rgb.min(.64).add(excess.div(excess.mul(2.78).add(1)))

  function dispose() {
    for (const t of [print, staples, face, back]) t.value.dispose()
    depth?.dispose()
    table.dispose()
    ports.dispose()
    material.dispose()
  }
  return { material, set, fill, depth, dispose, get spec() { return current } }
}
