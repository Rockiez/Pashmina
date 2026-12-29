import assert from 'node:assert/strict'
import * as T from 'three/webgpu'
import { vec4 } from 'three/tsl'
import { fabricMaterial, fabricResponse } from '../engine/textile.js'
import { chordFloor, pathSteps, pathTable, pathWidth, stackResponse, strata } from '../engine/optics/layer-stack.js'
import { createFabricSurface } from '../engine/surface.js'
import { softBox } from '../engine/light.js'
import { createShading } from '../engine/shading.js'

const equal = (x,y,e=1e-11) => assert(Math.abs(x-y) <= e, x + ' vs ' + y)
const coat = { thicknessMM: .08, absorption: .15, scattering: 11 }
const yarn = { thicknessMM: .42, absorption: 1.2, scattering: 4.3, phaseG: .41 }
const lining = { thicknessMM: .11, absorption: 4.2, scattering: 2, phaseG: -.1 }
const input = [ {...coat}, yarn, lining ]
const surfaceData = {color:0xffffff, weave:'plain', pitchMM:[1,1], roughness:.5}
const m = fabricMaterial({ ...surfaceData, layers: input, thicknessMM: 2 })
assert.equal(m.scattering,undefined)
assert.equal(m.absorption,undefined)
assert.deepEqual(fabricMaterial(m),m)
equal(m.thicknessMM, .61)
input[0].scattering = 33
input.reverse()
assert.equal(m.layers[0].scattering, 11)
assert.equal(m.layers[0].phaseG, .18)
assert(Object.isFrozen(m.layers) && m.layers.every(Object.isFrozen))
for (const layers of [null, [], [null], [{}], Array(2), [coat, {...coat, thicknessMM: 100}],
  ...['thicknessMM','absorption','scattering','phaseG'].flatMap(k =>
    [NaN, null, Infinity, -2, 2000].map(x => [{...coat, [k]:x}]))])
  assert.throws(() => fabricMaterial({...surfaceData,layers}), /layer|thicknessMM/)

// Independent shooting solution of the two-flux ODE. Start at the rear
// port with unit outgoing flux and no illumination from behind. Integrate
// absorption explicitly along the path, then normalize by incident light.
function reference(layers, scale) {
  let f = 1, b = 0, absorbed = 0
  for (const layer of layers.toReversed()) {
    const k = layer.absorption, s = layer.scattering * (1 - (layer.phaseG ?? .18)) * .5
    const steps = 300, h = layer.thicknessMM * scale / steps
    function rate(x,y) { return [k*x + s*(x-y), s*(x-y) - k*y, k*(x+y)] }
    for (let j = 0; j < steps; j++) {
      const a = rate(f,b)
      const c = rate(f+h*a[0]/2,b+h*a[1]/2)
      const d = rate(f+h*c[0]/2,b+h*c[1]/2)
      const e = rate(f+h*d[0],b+h*d[1])
      const advance = i => h * (a[i]+2*c[i]+2*d[i]+e[i])/6
      f += advance(0)
      b += advance(1)
      absorbed += advance(2)
    }
  }
  return {R:b/f, T:1/f, A:absorbed/f}
}

const response = fabricResponse(m)
assert(response.R > response.Rrev + .1)
const reversed = fabricResponse(fabricMaterial({...surfaceData,layers: m.layers.toReversed()}))
equal(response.R, reversed.Rrev)
equal(response.T, reversed.Trev)
equal(response.T, response.Trev)
const half = x => T.DataUtils.fromHalfFloat(T.DataUtils.toHalfFloat(x))
let maxResidual = 0, maxInterpolation = 0
const sweep = [0,.25,.5,.75,1].map(fuzz => fabricMaterial({
  ...surfaceData, fuzz, absorption:.25+fuzz, scattering:2+3*fuzz, thicknessMM:.2+.5*fuzz
}))
for (const material of [m, ...sweep]) {
  const layers = strata(material), table = pathTable(material).map(half)
  assert.equal(table.length, 4 * pathWidth)
  for (const density of [.48,.83,1,1.35]) for (const cosine of [0,.03,.42,.88,1]) {
    const scale = density / Math.sqrt((1-chordFloor)*cosine*cosine+chordFloor)
    const p = stackResponse(layers,scale)
    const r = reference(layers,scale), rev = reference(layers.toReversed(),scale)
    equal(p.R,r.R,2e-8)
    equal(p.Rrev,rev.R,2e-8)
    equal(p.T,r.T,2e-8)
    equal(p.Trev,rev.T,2e-8)
    assert(p.T >= p.C && p.C >= 0)
    const x = pathSteps*scale, j = Math.floor(x), t = x-j
    const sample = c => table[4*j+c]*(1-t) + table[4*j+c+4]*t
    for (const [i, key] of ['R','Rrev','T','C'].entries())
      maxInterpolation = Math.max(maxInterpolation, Math.abs(sample(i)-p[key]))
    maxResidual = Math.max(maxResidual, Math.abs(sample(0)+sample(2)+r.A-1),
      Math.abs(sample(1)+sample(2)+rev.A-1))
  }
}
assert(maxInterpolation < .001 && maxResidual < .001)
for (let n=1; n<=4; n++) {
  const layers = Array.from({length:n}, (_,i) => ({thicknessMM:.12*(i+1), absorption:.5+i, scattering:0}))
  const a = fabricResponse(fabricMaterial({...surfaceData,layers}))
  const tau = layers.reduce((sum,p) => sum+p.thicknessMM*p.absorption,0)
  equal(a.T, Math.exp(-tau))
  equal(a.C, a.T)
  equal(a.R, 0)
  for (const phaseG of [-1,0,1]) {
    const b = stackResponse(layers.map(p => ({...p, absorption:0, scattering:5, phaseG})))
    equal(b.R+b.T,1)
    equal(b.Rrev+b.Trev,1)
  }
}
for (const value of [0,5,1.5]) assert.throws(() => softBox(128,value),/one to four/)

// Build both backends without a GPU. Capture each real draw before the
// light reuses its proxy. Check that the peel reads only its predecessor,
// and that the moving mid-surface never depends on shell-only attributes.
const surface = createFabricSurface({positions: [0,0,0, 1,0,0, 0,1,0]}, {
  sample(t, rest, out) { out.set(rest); out[2] = t }
})
for (const closed of [false,true]) {
  const key = softBox(128, closed ? 4 : 3), rim = softBox(128, closed ? 4 : 3)
  key.set(new T.Vector3(0,0,1),1)
  rim.set(new T.Vector3(0,1,0),1)
  const shade = createShading(key,rim,m,closed)
  const visible = surface.geometry.clone()
  if (closed) {
    visible.setAttribute('skinSide',new T.BufferAttribute(Float32Array.of(1,-1,0),1))
    visible.setAttribute('shellRadius',new T.BufferAttribute(Float32Array.of(.0003,.0003,.0004),1))
  }
  assert.equal(shade.material.side,closed ? T.FrontSide : T.DoubleSide)
  const previous = {}, draws = []
  let target = previous
  const record = {
    getRenderTarget: () => target, setRenderTarget: t => { target = t },
    render(scene, eye) {
      const proxy = scene.children[0]
      assert.equal(proxy.geometry, surface.geometry)
      assert.equal(proxy.geometry.attributes.position.array,surface.positions)
      assert.equal(proxy.material.side,T.DoubleSide)
      assert.equal(scene.background.getHex(),0)
      draws.push({mesh:new T.Mesh(proxy.geometry,proxy.material),eye,target})
    }
  }
  surface.sample(.34)
  for (const lamp of [key,rim]) {
    lamp.render(record,surface.geometry,surface.geometry.boundingSphere)
    assert.equal(target, previous)
    for (const { texture } of lamp.targets) {
      assert.equal(texture.type,T.HalfFloatType)
      assert.equal(texture.magFilter,T.NearestFilter)
      assert(!texture.generateMipmaps)
    }
  }
  const all = [...key.targets,...rim.targets]
  assert.deepEqual(draws.map(d=>d.target),all)
  assert.throws(() => key.render({...record,render(){throw Error('interrupted')}},
    surface.geometry,surface.geometry.boundingSphere),/interrupted/)
  assert.equal(target, previous)
  const debug = new T.MeshBasicNodeMaterial()
  debug.fragmentNode = vec4(key.transmittance(),key.blockerCount())
  draws.push({mesh:new T.Mesh(visible,shade.material),eye:new T.PerspectiveCamera()},
    {mesh:new T.Mesh(surface.geometry,debug),eye:new T.PerspectiveCamera()})
  for (const gl of [false,true]) {
    const canvas = {width:1,height:1,style:{},getContext(){return null}}
    const renderer = new T.WebGPURenderer({canvas,forceWebGL:gl})
    renderer._bindings = undefined
    renderer.hasFeature = () => false
    for (const [i,{mesh,eye}] of draws.entries()) {
      const builder = new (gl ? T.GLSLNodeBuilder : T.WGSLNodeBuilder)(mesh,renderer)
      builder.scene = new T.Scene()
      builder.camera = eye
      builder.build()
      const fs = builder.fragmentShader, vs = builder.vertexShader
      const textures = builder.uniforms.fragment.map(u=>u.node.value).filter(t=>t?.isTexture)
      const maps = textures.filter(t=>t.isRenderTargetTexture)
      assert(textures.length <= 16)
      assert.doesNotMatch(vs+fs,/\bNaN\b|\bInfinity\b|\bundefined\b/)
      assert.doesNotMatch(fs,/^\t\t+.*\b(?:dpdx|dpdy|dFdx|dFdy|fwidth|textureSample)\(/m)
      if (i < all.length) {
        const peel = i % key.targets.length
        assert.doesNotMatch(vs,/skinSide|shellRadius|\bwarp\b/)
        assert.equal(maps.length,peel ? 1 : 0)
        if (peel) {
          assert.equal(maps[0],all[i-1].texture)
          assert(fs.includes('discard') && fs.includes(gl ? 'texelFetch(' : 'textureLoad('))
        }
      } else if (i === all.length) {
        assert.equal(vs.includes('skinSide'),closed)
        assert.equal(vs.includes('shellRadius'),closed)
        assert.equal(maps.length,all.length)
        assert.equal(textures.length,all.length+6)
      } else assert.equal(maps.length,key.targets.length)
    }
  }
  shade.set(sweep[2])
  assert.throws(() => shade.set({...surfaceData,layers:[]}),/layer/)
  assert.throws(() => shade.set('unknown'),/material object/)
  assert.deepEqual(shade.spec,sweep[2])
  let released = 0
  for (const t of all) t.addEventListener('dispose',()=>released++)
  shade.dispose()
  key.dispose()
  rim.dispose()
  debug.dispose()
  visible.dispose()
  assert.equal(released,all.length)
}
surface.dispose()
console.log('Fabric stack, independent absorption, angular LUT and WGSL/GLSL peels verified.',
  {maxResidual,maxInterpolation})
