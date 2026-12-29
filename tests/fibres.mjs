import assert from 'node:assert/strict'
import { Color, RepeatWrapping, ClampToEdgeWrapping, NoColorSpace } from 'three/webgpu'
import { uniform } from 'three/tsl'
import { createWeave } from '../materials/cashmere/weave.js'
import { DRIFT, FIBRE_SPAN, NAP_SPAN, MEAN_COVERAGE, SLOPE_VARIANCE, yarnStructure } from '../materials/cashmere/cashmere.js'
import { loftMap } from '../materials/cashmere/loft.js'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'

const material = createWeave(uniform(new Color(0xffffff)))
const samples = new Set()
material.colorNode.traverse(n => { if (n.isTextureNode) samples.add(n) })
// .grad() keeps its original texture node by reference. Count the four
// derivative-filtered fetches, and verify the source nodes belong to them.
const samplers = [...samples].filter(n => n.value.wrapS===RepeatWrapping)
const repeated = samplers.filter(n => n.gradNode?.length===2)
assert.equal(new Set(samplers.map(n=>n.value)).size,1,'Surface locks and yarn crowns share one spun tile')
assert(samplers.every(n=>repeated.includes(n)||repeated.some(r=>r.referenceNode===n)),
  'No extra unfiltered fibre fetches')
const field = [...samples].find(n => n.value.name === 'Full shawl · variation')
assert(field && repeated.length === 4, 'Expected two fibre scales and two yarn crown directions')
for (const n of repeated) {
  let displaced = false
  n.uvNode.traverse(dep => { if (dep === field) displaced = true })
  assert(displaced, 'Each fibre scale must follow the whole-shawl map')
  assert(n.value.generateMipmaps, 'Fine detail must filter down at a distance')
}

// Sample the dye channel of each scale independently. A uniform tint or
// uncorrelated speckle could hide a repeat in a composite brightness test.
function read(map, u, v, channel) {
  const { width, height, data } = map.image
  const x = (u - Math.floor(u)) * width - .5, y = (v - Math.floor(v)) * height - .5
  const i = Math.floor(x), j = Math.floor(y), s = x - i, t = y - j
  const at = (a, b) => data[4 * ((b + height) % height * width + (a + width) % width) + channel]
  return ((1-s) * ((1-t) * at(i,j) + t * at(i,j+1)) +
    s * ((1-t) * at(i+1,j) + t * at(i+1,j+1))) / 255
}

const tile = repeated[0].value
const {data,width,height}=tile.image
let sum=0, squares=0
for(let i=3;i<data.length;i+=4){
  const area=data[i]/255
  sum+=area
  squares+=area*area
}
const mean=sum/(width*height), sigma=Math.sqrt(squares/(width*height)-mean*mean)
assert(Math.abs(mean-MEAN_COVERAGE)<.0001,'A stale coverage reference biases the distant colour')
assert(sigma>.1 && sigma<.23,'Sparse down must be resolved without saturating the whole tile')
console.log('Mean flyaway coverage',mean.toFixed(5),'sigma',sigma.toFixed(4))
function tone(x, y, span) {
  const dx = DRIFT * (read(field.value, x/LENGTH, y/WIDTH, 0) - .5)
  const dy = DRIFT * (read(field.value, x/LENGTH, y/WIDTH, 1) - .5)
  return span === FIBRE_SPAN
    ? read(tile, (x+dx)/span, (y+dy)/span, 2)
    : read(tile, (x+dy)/span+.27, (dx-y)/span+.13, 2)
}

let seed = 7591
const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296)
function correlation(span, sx, sy) {
  let a = 0, b = 0, ab = 0, aa = 0, bb = 0
  // A one-texel margin keeps bilinear samples inside the clamped map.
  const n = 32768, mx = LENGTH / field.value.image.width, my = WIDTH / field.value.image.height
  for (let i = 0; i < n; i++) {
    const x = mx + rand() * (LENGTH - 2*mx - sx), y = my + rand() * (WIDTH - 2*my - sy)
    const p = tone(x, y, span), q = tone(x+sx, y+sy, span)
    a += p; b += q; ab += p*q; aa += p*p; bb += q*q
  }
  return (n*ab - a*b) / Math.sqrt((n*aa - a*a) * (n*bb - b*b))
}

for (const span of [FIBRE_SPAN, NAP_SPAN]) {
  const pixel = span / tile.image.width
  const near = [correlation(span, pixel, 0), correlation(span, 0, pixel)]
  const far = [correlation(span, span, 0), correlation(span, 0, span), correlation(span, 2*span, 0)]
  console.log(`Fibres ${span}  adjacent ${near.map(x => x.toFixed(3))}  repeat ${far.map(x => x.toFixed(3))}`)
  assert(near.every(x => x > .35 && x < .97), 'Fine grain needs local structure')
  assert(far.every(x => Math.abs(x) < .1), 'Visible repetition at the tile period')
}

// The same material-space relief must supply all four slope taps and the
// centre value. Sample both resolutions independently of the lighting.
const yarns=[...samples].filter(n=>n.value.name.startsWith('Yarn structure'))
assert.equal(yarns.length,5,'Yarn bump needs a centre and four neighbours')
assert.equal(new Set(yarns.map(n=>n.value)).size,1,'Reuse one height field')
function checkBundles(map){
  const {width:w,height:h,data}=map.image
  assert.equal(map.wrapS,ClampToEdgeWrapping)
  assert.equal(map.wrapT,ClampToEdgeWrapping)
  assert.equal(map.colorSpace,NoColorSpace)
  assert(map.generateMipmaps && Math.abs(h-w*WIDTH/LENGTH)<=.5)
  let n=0, low=0, high=0, slope=0, gap=0
  const sum=[0,0,0,0],square=[0,0,0,0]
  for(let y=1;y<h-1;y+=3)for(let x=1;x<w-1;x+=3){
    const i=4*(y*w+x)
    const dx=(data[i-4]-data[i+4])/255,dy=(data[i-4*w]-data[i+4*w])/255
    const variance=SLOPE_VARIANCE*(dx*dx+dy*dy)
    const rough=Math.sqrt(Math.max(0,data[i+2]/255-variance))
    const channels=[data[i]/255,data[i+1]/255,rough,data[i+3]/255]
    for(let k=0;k<4;k++){
      sum[k]+=channels[k]
      square[k]+=channels[k]*channels[k]
    }
    n++
    low+=channels[1]<.4
    high+=channels[1]>.6
    slope+=variance
    gap+=Math.abs(data[i]-data[4*(y*w+(x+Math.floor(w/2))%w)])/255
  }
  const sd=sum.map((s,k)=>Math.sqrt(square[k]/n-(s/n)**2))
  console.log(w+'×'+h+' yarn height, warp, roughness, density σ',sd.map(x=>x.toFixed(3)).join(', '))
  assert(sd.every(x=>x>.04 && x<.27),'Each channel should retain fine variation')
  assert(low/n>.15 && high/n>.15,'Both thread directions should be visible')
  assert(sum[2]/n>.59 && sum[2]/n<.77 && slope/n>.007,'Missing roughness or unresolved slopes')
  assert(gap/n>.10,'Yarn structure repeats at half the shawl length')
}
checkBundles(yarns[0].value)
const comb=loftMap(null,true)
const mobileYarns=yarnStructure(true,comb)
comb.dispose()
assert(mobileYarns.image.width<yarns[0].value.image.width)
checkBundles(mobileYarns)
mobileYarns.dispose()
material.dispose()
