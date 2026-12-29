import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { createFabric, createFabricSurface, gridIndices } from '@rockiez/pashmina/fabric'
import { createShawlModel } from '@rockiez/pashmina/shawl'
import { poseAtTime } from '../src/timing.js'
import { notices } from '../scripts/notices.mjs'
import { PlaneGeometry } from 'three/webgpu'

const read = path => readFile(path, 'utf8')
await assert.rejects(createFabric(null, {}), /HTML canvas/)
const canvas = { getContext() {}, getBoundingClientRect() {} }
for (const material of [undefined, 'wool','denim','linen','satin',{preset:'wool'}])
  await assert.rejects(createFabric(canvas, {mesh:{},material}), /material object/)
const bundle = await read('lib/fabric.js')
assert(bundle.includes(notices()))
for (const text of [bundle,await read('lib/pashmina.js'),await read('dist/Pashmina.html')])
  assert.doesNotMatch(text, /#b5886f|#77142c|#ede1c5|#244360|Unknown fabric preset/i)
for (const folder of ['examples','dist/examples','site/examples']) {
  const files=await readdir(folder+'/fabric')
  assert.deepEqual(files,['index.html'])
  const redirect=await read(folder+'/fabric/index.html')
  assert.match(redirect, /http-equiv="refresh" content="0; url=\.\.\/\.\.\/"/)
  assert.doesNotMatch(redirect, /<script|<canvas|<button/)
}
assert.doesNotMatch(bundle, /application\/wasm;base64|pashmina-motion|wind\.wasm|Kashmir|createPashmina/)
for (const name of await readdir('engine', {recursive:true})) {
  if (!name.endsWith('.js')) continue
  const source = await read('engine/' + name)
  assert.doesNotMatch(source, /(?:from\s*|import\()['"](?:virtual:|[^'"]*(?:\/src\/|\/demo\/|\/assembly\/|\/tests\/|\/examples\/))/, name)
  assert.doesNotMatch(source, /\b(?:location\.search|document\.(?:getElementById|querySelector|body))\b/, name)
}
// Only the shared engine owns the canvas, frame loop and draw ordering.
// A new design may provide fields, motion and attachments but a second
// gallery renderer would defeat the independent material entry point.
for (const name of await readdir('src', {recursive:true})) {
  if (!name.endsWith('.js')) continue
  const js=await read('src/'+name)
  assert.doesNotMatch(js,/\b(?:new\s+(?:T\.)?(?:WebGPURenderer|WebGLRenderer|Scene|Mesh|RenderPipeline|MeshBasicNodeMaterial)|renderer\.render|setAnimationLoop)\s*\(/,name)
}
for (const name of await readdir('materials/cashmere', {recursive:true})) {
  if (!name.endsWith('.js')) continue
  const js=await read('materials/cashmere/'+name)
  assert.doesNotMatch(js,/(?:from\s*|import\()['"](?:virtual:|[^'"]*(?:\/src\/|\/demo\/|\/assembly\/|\/tests\/|\/examples\/))/,name)
  assert.doesNotMatch(js,/\b(?:WebGPURenderer|WebGLRenderer|setAnimationLoop)\s*\(/,name)
}
for (const name of ['index','fabric','cashmere','shawl']) {
  for (const folder of ['dist','site']) {
    assert.equal((await readFile(folder + '/lib/' + name + '.js')).equals(await readFile('lib/' + name + '.js')), true)
    assert.equal(await read(folder + '/lib/' + name + '.d.ts'), await read(name + '.d.ts'))
  }
}
// The public entry and the self-contained file must open the same three dyes.
for (const path of ['index.html','dist/index.html','site/index.html','dist/Pashmina.html']) {
  const page = await read(path)
  const group = page.match(/<div class="swatches"[^>]*>(.*?)<\/div>/s)?.[1]
  assert(group, path)
  assert.deepEqual([...group.matchAll(/<button title="([^"]+)"/g)].map(x=>x[1]),
    ['原绒白','茜草红','藏青蓝'], path)
  assert.match(page, /<canvas id="stage"/)
  assert.doesNotMatch(page, /id="materials"|id="models"|examples\/fabric\/|studies\.js/)
}
assert(!(await readdir('dist')).includes('Fabric-Studio.html'))
const offline = await read('dist/Pashmina.html')
assert.match(offline, /id="embedded-wind"/)
assert.doesNotMatch(offline, /<script[^>]+src=|<link[^>]+rel="stylesheet"/)
const wasm = await readFile('public/wind.wasm')
const wardrobe=await read('lib/shawl.js')
assert.equal(wardrobe.split(wasm.toString('base64')).length,2,'Embed the solver exactly once')
assert.doesNotMatch(await read('lib/cashmere.js'),/pashmina-motion|application\/wasm;base64/)
const compat=await read('lib/index.js')
assert(compat.includes('./fabric.js') && compat.includes('./shawl.js'))
assert.doesNotMatch(compat,/WebGPURenderer|pashmina\.js|application\/wasm;base64/)
assert(compat.length<2048,'Package root must remain a thin adapter')

for (const compact of [true,false]) {
  const {mesh, clips} = await createShawlModel({compact})
  const nx = compact ? 144 : 216, ny = compact ? 72 : 104
  const original = new PlaneGeometry(1,1,nx,ny)
  const order = original.index.array
  for (let j=0; j<order.length; j+=3) [order[j+1],order[j+2]] = [order[j+2],order[j+1]]
  assert.deepEqual(Uint32Array.from(order),mesh.indices)
  assert.deepEqual(gridIndices(nx,ny),mesh.indices)
  for (let j=0; j<=ny; j++) for (let i=0; i<=nx; i++) original.attributes.uv.setY(j*(nx+1)+i,j/ny)
  assert.deepEqual(original.attributes.uv.array,mesh.uv)
  assert(Math.abs(Math.max(...mesh.grain)-2137.5) < .001)
  original.dispose()
  const {instance:{exports:api}} = await WebAssembly.instantiate(wasm,{env:{abort(){throw new Error('WASM aborted')}}})
  const address = api.__new(mesh.positions.byteLength,1)
  const expected = new Float32Array(api.memory.buffer,address,mesh.positions.length)
  const surface = createFabricSurface(mesh)
  assert.deepEqual(clips.map(x=>x.name),['spiral','gust','detail'])
  for (const [i,clip] of clips.entries()) {
    surface.setMotion(clip)
    for (const t of [0, 1.42, 17.58, 29.95, 30]) {
      api.shape(address,nx,ny,poseAtTime(t),+(i===1),+(i===2))
      const actual = surface.sample(t)
      assert.deepEqual(actual,expected.map(x=>x*.25))
    }
  }
  // Swapping the three motions must preserve the 30 s loop and rest mesh.
  const poses=[]
  for (const clip of clips) {
    surface.setMotion(clip)
    const first=surface.sample(.75).slice()
    assert.notDeepEqual(first,mesh.positions)
    for (const other of poses) assert.notDeepEqual(first,other)
    poses.push(first)
    surface.sample(19)
    assert.deepEqual(surface.sample(30.75),first)
    assert(surface.normals.every(Number.isFinite))
  }
  surface.setMotion(null)
  assert.deepEqual(surface.positions,mesh.positions)
  surface.dispose()
}
console.log('Independent bundle, three dyes, two loom sizes, 30 metre-space poses and clip swaps verified.')
