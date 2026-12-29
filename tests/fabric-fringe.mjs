import assert from 'node:assert/strict'
import { PerspectiveCamera, PlaneGeometry, Scene, Vector3, WebGPURenderer } from 'three/webgpu'
import { uniform } from 'three/tsl'
import { gridIndices } from '../engine/geometry.js'
import { createFabricSurface } from '../engine/surface.js'
import { boundaryLoops, createFabricConstruction } from '../engine/construction.js'
import { createFringeCurves, createFringe } from '../engine/fringe.js'
import { softBox } from '../engine/light.js'
import { fabricMaterial } from '../engine/textile.js'

function sheet(x) {
  const positions = [0,.05].flatMap(y => x.flatMap(v => [v,y,0]))
  return createFabricSurface({positions, indices: gridIndices(x.length-1,1)})
}
const xyz = (p,i) => new Vector3().fromArray(p,3*i)
const near = (a,b,tolerance=2e-8) => assert(Math.abs(a-b) < tolerance, a + ' vs ' + b)
const points = f => f.geometry.attributes.position.array
const stride = f => points(f).length / (3*f.count)
const root = (f,i) => xyz(points(f),i*stride(f))
const tip = (f,i) => xyz(points(f),(i+1)*stride(f)-1)
const arc = (f,i) => {
  let length = 0
  for (let j=1; j<stride(f); j++) {
    const k = i*stride(f)+j
    length += xyz(points(f),k).distanceTo(xyz(points(f),k-1))
  }
  return length
}
const coarse = sheet([0,.1]), fine = sheet([0,.0001,.003,.007,.0075,.04,.099,.1])
const bottom = s => ({a,b}) => s.reference[3*a+1] === 0 && s.reference[3*b+1] === 0
const trim = {lengthMM: 32, spacingMM: 10, strands: 4}
const fringe = createFringeCurves(coarse, {...trim, select: bottom(coarse)})
const dense = createFringeCurves(fine, {...trim, select: bottom(fine)})
assert.equal(fringe.count,40)
assert.deepEqual(points(fringe),points(dense), 'Tessellation changed the groom')
const initial = points(fringe).slice()
const lengths = Array.from({length:fringe.count}, (_,i) => arc(fringe,i))
const bases = lengths.map((_,i) => root(fringe,i))
for (const [i,p] of bases.entries()) {
  assert.equal(p.y,0)
  assert.equal(p.z,0)
  assert.equal(Math.floor(p.x*100),Math.floor(i/4))
  assert(tip(fringe,i).y < 0)
  assert(lengths[i] > .019 && lengths[i] < .048)
}
near(lengths.reduce((a,b)=>a+b)/lengths.length,.032,.003)
assert(Math.max(...lengths)-Math.min(...lengths) > .004)

// A single run from the last edge through the first is 150 mm. Rounding
// the two spans independently would produce nine knots instead of eight.
const wrap = createFringeCurves(coarse,{select:({edge})=>edge===3 || edge===0,spacingMM:18,strands:1})
assert.equal(wrap.count,8)
for (let i=0; i<wrap.count; i++) assert(root(wrap,i).x === 0 || root(wrap,i).y === 0)
wrap.dispose()

// Welded geometry can have two UVs at the same position. The selector
// still sees the original pair of indices from the triangle for each edge.
const split = createFabricSurface({
  positions:[0,0,0, .1,0,0, 0,.05,0, 0,.05,0, .1,0,0, .1,.05,0],
  uv:[0,0, 1,0, 0,1, .5,1, 1,.5, 1,1]
})
const welded = createFabricConstruction(split,{weld:true}), seen = []
const seam = createFringeCurves(split,{...trim,select:({a,b})=>{seen.push([a,b]); return true}},welded)
assert.deepEqual(seen,[[0,1],[4,5],[5,3],[2,0]])
assert.equal(seam.count,120)
assert(points(seam).every(Number.isFinite))
seam.dispose()
welded.dispose()
split.dispose()

// Wind is reproducible, and does not stretch, pin or randomize the tips.
fringe.update(coarse.positions,1.25,9)
const breeze = points(fringe).slice()
assert.notDeepEqual(initial,breeze)
for (const [i,p] of bases.entries()) {
  assert.deepEqual(root(fringe,i),p)
  near(arc(fringe,i),lengths[i])
  const k = (i+1)*stride(fringe)-1
  const derivative = xyz(breeze,k).sub(xyz(breeze,k-1)).normalize()
  const axis = xyz(fringe.geometry.attributes.fringeAxis.array,k)
  assert(axis.dot(derivative) > .99999)
}
fringe.update(coarse.positions,9,9)
assert.deepEqual(points(fringe),initial)
fringe.update(coarse.positions,1.25,9)
assert.deepEqual(points(fringe),breeze)
fringe.update(coarse.positions,1.25,9)
assert.deepEqual(points(fringe),breeze)

// Only the opposite corner moves out of the XY plane. This must rotate
// the free yarn into XZ while every attachment stays fixed on its edge.
const still = createFringeCurves(coarse,{...trim,select:bottom(coarse),wind:0,fall:0})
const flat = points(still).slice()
still.update(coarse.positions,4)
assert.deepEqual(points(still),flat)
const rolled = coarse.positions.slice()
rolled[8] = rolled[7]; rolled[7] = 0
still.update(rolled,4)
for (let i=0; i<flat.length; i+=3) {
  near(points(still)[i],flat[i])
  near(points(still)[i+1],-flat[i+2])
  near(points(still)[i+2],flat[i+1])
}
const falling = createFringeCurves(coarse,{...trim,select:bottom(coarse),wind:0,fall:1})
falling.update(rolled,4)
for (const [i,p] of bases.entries()) {
  assert.deepEqual(root(falling,i),p)
  assert(tip(falling,i).y < tip(still,i).y)
  near(arc(falling,i),arc(still,i))
}
// A collapsed animated triangle has no normal. Neither invalid directions
// nor orientation from a previous frame should leak into the next pose.
still.update(new Float32Array(rolled.length),4)
assert(points(still).every(Number.isFinite))
still.update(coarse.positions,4)
assert.deepEqual(points(still),flat)

const shell = createFabricConstruction(coarse, {hem: 1.9})
const attached = createFringeCurves(coarse,{...trim,select:bottom(coarse)},shell)
const edge = shell.loops[0].indexOf(0)
function checkEdge() {
  const p = shell.geometry.attributes.position.array
  const a = xyz(p,shell.rim(0,edge)), b = xyz(p,shell.rim(0,edge+1))
  for (const [i,base] of bases.entries()) {
    const expected = new Vector3().lerpVectors(a,b,base.x/coarse.reference[3])
    near(root(attached,i).distanceTo(expected),0)
  }
}
checkEdge()
assert(root(attached,0).y < -.001)
const contact = coarse.pick([.01,.001,.1],[0,0,-1])
coarse.press(contact,.16,.012)
coarse.sample(0)
shell.update()
attached.update(coarse.positions)
checkEdge()
assert(root(attached,0).z < -.005)
fringe.update(coarse.positions)
for (const [i,base] of bases.entries()) {
  const expected = xyz(coarse.positions,0).lerp(xyz(coarse.positions,1),base.x/coarse.reference[3])
  near(root(fringe,i).distanceTo(expected),0)
}

// Inner and outer rims have opposite winding. A hole must grow inwards.
const panel = []
for (let j=0; j<=3; j++) for (let i=0; i<=3; i++) panel.push(.02*i,.02*j,0)
const window = createFabricSurface({positions:panel,indices:gridIndices(3,3).filter((_,i)=>Math.floor(i/6)!==4)})
const hole = boundaryLoops(window).findIndex(loop => loop.length === 4)
const inner = createFringeCurves(window,{boundary:hole,spacingMM:5,lengthMM:4,wind:0,fall:0})
assert.equal(inner.count,64)
for (let i=0; i<inner.count; i++) {
  const base = root(inner,i), free = tip(inner,i)
  const axis = Math.abs(base.x-.03) > .00999 ? 'x' : 'y'
  assert(Math.abs(free[axis]-.03) < .01)
}
const closed = createFabricSurface({positions:[0,0,0,.1,0,0,0,.1,0,0,0,.1],
  indices:[0,2,1,0,1,3,1,2,3,0,3,2]})
const empty = createFringeCurves(closed,true)
assert.equal(empty.count,0)
for (const bad of [{lengthMM:0},{spacingMM:-1},{strands:1.2},{wind:NaN},{fall:-1},
  {boundary:2},{select:true},{spacingMM:1e-20}]) assert.throws(() => createFringeCurves(fine,bad))

// Build both Three node graphs without a GPU, checking actual light bindings.
const key = softBox(32), rim = softBox(32), fill = uniform(.22)
const drawn = createFringe(fine,key,rim,fill,true)
drawn.set(fabricMaterial({weave:'plain',color:0xffffff,pitchMM:[1,1],roughness:.5,
  thicknessMM:1,absorption:1,scattering:1}))
assert.equal(drawn.count,240)
for (const forceWebGL of [true,false]) {
  const renderer = new WebGPURenderer({forceWebGL,canvas:{width:640,height:480}})
  renderer._bindings = undefined
  renderer.hasFeature = () => false
  if (forceWebGL) renderer.backend.extensions = new Set()
  const builder = renderer.backend.createNodeBuilder(drawn.lines,renderer)
  builder.scene = new Scene()
  builder.camera = new PerspectiveCamera()
  builder.build()
  const uniforms = builder.uniforms.fragment.map(u=>u.node)
  for (const node of [key.axis,rim.axis,key.power,rim.power,fill]) assert(uniforms.includes(node))
  assert(uniforms.filter(n=>n.value?.isRenderTargetTexture).length >= 2)
  assert.match(builder.vertexShader,/fringeAxis/)
  assert.match(builder.vertexShader,/fringeProfile/)
}
for (const obj of [drawn,key,rim,inner,empty,attached,shell,still,falling,fringe,dense,coarse,fine,window,closed])
  obj.dispose()
console.log('Fringe rest arc, moving edge and roll, touch, folded frame, length, wind, holes and WGSL/GLSL light bindings passed.')

if (process.argv.includes('--bench')) {
  // Time only the CPU curve update and its buffer writes. The sheet pose
  // and rim are held still, with a 30-second wind period.
  const input = new PlaneGeometry(2.1375,.62,200,64)
  const surface = createFabricSurface(input), construction = createFabricConstruction(surface)
  for (const ends of [true,false]) {
    const select = ends ? ({a,b})=>surface.reference[3*a] === surface.reference[3*b] : undefined
    const curves = createFringeCurves(surface,{select},construction)
    const samples = []
    for (let i=0; i<360; i++) {
      const start = performance.now()
      curves.update(surface.positions,i/60,30)
      if (i>=60) samples.push(performance.now()-start)
    }
    samples.sort((a,b)=>a-b)
    const {position,fringeAxis} = curves.geometry.attributes
    const bytes = position.array.byteLength + fringeAxis.array.byteLength
    console.log({ends, strands:curves.count, dynamicBytes:bytes, frames:samples.length,
      meanMS:samples.reduce((sum,t)=>sum+t,0)/samples.length, medianMS:samples[149],
      p95MS:samples[284], p99MS:samples[296]})
    curves.dispose()
  }
  construction.dispose()
  surface.dispose()
  input.dispose()
}
