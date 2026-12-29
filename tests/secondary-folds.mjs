// node tests/secondary-folds.mjs [candidate.wasm] [saved-pre-wrinkle.wasm]
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { LENGTH, WIDTH, MM } from '../materials/cashmere/dimensions.js'

async function load(path) {
  const { instance } = await WebAssembly.instantiate(await readFile(path), {
    env: { abort() { throw Error('Drape simulation aborted') } }
  })
  return instance.exports
}
const api = await load(process.argv[2] ?? new URL('../public/wind.wasm', import.meta.url))
const old = process.argv[3] && await load(process.argv[3])
const angle = (a,b,k) => 360 / Math.PI * Math.asin(.5 * Math.hypot(
  a[k]-b[k], a[k+1]-b[k+1], a[k+2]-b[k+2]))
const percentile = (a,p) => a[Math.floor(p*a.length)]

for (const [nx,ny] of [[144,72],[216,104]]) {
  const count = (nx+1)*(ny+1), row = (nx+1)*3
  const pp = api.__new(12*count,1), np = api.__new(12*count,1), hp = api.__new(8*count,1)
  const positions = new Float32Array(api.memory.buffer,pp,3*count)
  const normals = new Float32Array(api.memory.buffer,np,3*count)
  const ref = old?.__new(12*count,1)
  const legacy = old && new Float32Array(old.memory.buffer,ref,3*count)
  function pose(time,active) {
    const cue = (active ? api.shape : api.shapeWithoutWrinkles)(pp,nx,ny,time,0,0)
    if (old && !active) {
      assert.equal(cue,old.shape(ref,nx,ny,time,0,0))
      assert.deepEqual(positions,legacy,'Disabling wrinkles changed the original choreography')
    }
    api.normals(pp,np,nx,ny)
    const raw = normals.slice()
    api.uniformHorizons(pp,np,hp,nx,ny,0)
    const uniform = normals.slice()
    normals.set(raw)
    api.horizons(pp,np,hp,nx,ny,0)
    for (const j of [0,ny])
      assert.deepEqual(normals.subarray(j*row,(j+1)*row),uniform.subarray(j*row,(j+1)*row),'Rim smoothing changed')
    return {cue,p:positions.slice(),raw,uniform,soft:normals.slice()}
  }

  // Classify points using only the unmodified final mesh. The shorter
  // principal chord of a roughly 60 mm patch estimates available slack.
  const ix = Math.round(.12*nx/LENGTH), iy = Math.round(.12*ny/WIDTH)
  function shortening(p,k) {
    let xx = 0, yy = 0, xy = 0
    for (let i=k;i<k+3;i++) {
      const x = (p[i+3*ix]-p[i-3*ix])*nx/(2*LENGTH*ix)
      const y = (p[i+row*iy]-p[i-row*iy])*ny/(2*WIDTH*iy)
      xx += x*x
      yy += y*y
      xy += x*y
    }
    return 1-Math.sqrt(.5*(xx+yy-Math.hypot(xx-yy,2*xy)))
  }

  const raw = [], uniform = [], soft = [], edge = []
  const slack = new Float64Array(count), taut = new Float64Array(count)
  const relaxed = new Uint32Array(count), stretched = new Uint32Array(count)
  let peak = 0
  const start = pose(0,true)
  for (let frame=0;frame<36;frame++) {
    const time = 15*frame/36, a = pose(time,false), b = pose(time,true)
    assert.equal(a.cue,b.cue,'Wrinkles retimed the performance')
    for (const y of [0,ny]) for (let x=0;x<=nx;x++) edge.push(angle(a.soft,b.soft,y*row+3*x))
    for (let y=iy;y<=ny-iy;y+=2) for (let x=ix;x<=nx-ix;x+=2) {
      const id = y*(nx+1)+x, k = id*3
      raw.push(angle(a.raw,b.raw,k))
      uniform.push(angle(a.uniform,b.uniform,k))
      soft.push(angle(a.soft,b.soft,k))
      let lift = 0
      for (let j=k;j<k+3;j++) lift += (b.p[j]-a.p[j])*a.raw[j]*MM
      peak = Math.max(peak,Math.abs(lift))
      const compression = shortening(a.p,k)
      if (compression > .018) { slack[id] += lift*lift; relaxed[id]++ }
      if (compression < .003) { taut[id] += lift*lift; stretched[id]++ }
    }
  }
  // Follow the same material samples as they tighten and relax. Stationary
  // embossing can look plausible in a single pose yet fail this comparison.
  let pairs = 0, high = 0, low = 0
  for (let i=0;i<count;i++) if (relaxed[i] && stretched[i]) {
    pairs++
    high += slack[i]/relaxed[i]
    low += taut[i]/stretched[i]
  }
  const looseMM = Math.sqrt(high/pairs), tautMM = Math.sqrt(low/pairs)
  for (const a of [raw,uniform,soft,edge]) a.sort((x,y)=>x-y)
  const stats = a => [.9,.99].map(p=>+percentile(a,p).toFixed(3))
  console.log(nx,ny,{ pairs,looseMM,tautMM,peak,rawDegrees:stats(raw),
    uniformDegrees:stats(uniform),shadedDegrees:stats(soft),rimDegrees:stats(edge) })
  assert(percentile(soft,.9)>percentile(uniform,.9)&&percentile(soft,.9)<percentile(raw,.9),'Adaptive filtering did not preserve more of the original slopes')
  assert(pairs>count*.05 && looseMM>.4 && looseMM>4*tautMM,'Fold height must follow local slack')
  assert(peak<8 && percentile(edge,.99)<1.5,'Secondary folds overwhelmed the drape or hem')
  assert(percentile(raw,.9)>3 && percentile(soft,.9)>1.8,'Folds vanished under the nap filter')
  assert.deepEqual(pose(15,true),start,'Loop seam')
  assert.deepEqual(pose(0,true),start,'Scrubbing history leaked into the pose')
}
