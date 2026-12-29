import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three/webgpu'

// Repeat each draft an integer number of times along each axis. No clipping
// at the seam, even for asymmetric repeats such as a 3-by-7 custom pattern.
export function repeatFor(weave) {
  const span = period => period * Math.ceil(40 / period)
  return Array.isArray(weave) ? [span(weave[0].length), span(weave.length)] : [40,40]
}

function tile(data, size, name, height = size) {
  const image = new DataTexture(data, size, height)
  image.wrapS = image.wrapT = RepeatWrapping
  image.magFilter = LinearFilter
  image.minFilter = LinearMipmapLinearFilter
  image.anisotropy = 8
  image.generateMipmaps = true
  image.name = name
  image.needsUpdate = true
  return image
}

function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
const byte = x => Math.min(255, Math.max(0, Math.round(255*x)))

// One construction in yarn space per face. A thread keeps its identity
// across intersections. Long floats on the satin face have no fake crimp
// between neighbouring crossings. Mip levels integrate coverage and normals.
export function weaveTile(weave, back = false) {
  const [cols, rows] = repeatFor(weave)
  const width = 10, size = width * cols, height = width * rows
  const rng = random(75389)
  const yarn = length => Array.from({length}, () => [.79 + rng() * .13, rng(), rng() * 2 * Math.PI])
  const warp = yarn(rows), weft = yarn(cols)
  const satin = weave === 'satin', twill = weave === 'twill'
  const asWarp = (x, y) => back !== (Array.isArray(weave) ? weave[y % weave.length][x % weave[0].length] === '1' :
    satin ? (x + 2*y) % 5 !== 0 :
    twill ? (x + y) % 4 < 2 : (x + y) % 2 === 0)
  const radius = satin ? 1.19 : twill ? 1.075 : 1.01
  const floats = new Float32Array(size * height)
  const data = new Uint8Array(4 * size * height)
  const tau = Math.PI * 2 / size, phase = Math.PI * 2 / height
  for (let j = 0; j < height; j++) for (let i = 0; i < size; i++) {
    const a = j * size + i
    const u = (i + .5 + .28*Math.sin(j*phase*3)) / width
    const v = (j + .5 + .22*Math.sin(i*tau*4)) / width
    const x = Math.floor(u), y = Math.floor(v)
    const U = warp[y], V = weft[x]
    const dy = (v - y - .5) * 2 / (radius * U[0] + .065 * Math.sin(i * tau * 6 + U[2]))
    const dx = (u - x - .5) * 2 / (radius * V[0] + .047 * Math.sin(j * phase * 5 + V[2]))
    const raised = asWarp(x, y)
    const hu = Math.sqrt(Math.max(0, 1 - dy*dy))
    const hv = Math.sqrt(Math.max(0, 1 - dx*dx))
    const h1 = hu * (raised ? 1 : .53), h2 = hv * (raised ? .53 : 1)
    const ratio = Math.max(0, Math.min(1, .5 + 2.6 * (h1 - h2)))
    const shade = U[1] * ratio + V[1] * (1 - ratio)
    floats[a] = Math.max(h1, h2) + .085 * shade
    data[4*a+2] = byte(ratio)
    data[4*a+3] = byte(.56 * Math.max(h1,h2) + .19 * shade + .25 * Math.min(1, 2*(hu+hv)))
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < size; x++) {
    const a = y * size + x
    const dx = floats[a+(x ? -1 : size-1)] - floats[a+(x === size-1 ? 1-size : 1)]
    const dy = floats[a+(y ? -size : size*(height-1))] - floats[a+(y === height-1 ? size*(1-height) : size)]
    data[4*a] = byte(.5 + dx * .59)
    data[4*a+1] = byte(.5 + dy * .59)
  }
  return tile(data, size, (Array.isArray(weave) ? 'draft' : weave) + (back ? ' reverse' : ' face'), height)
}

// Seeded short staple fibres and slubs. Tilt varies in patches, then per
// strand. A second, incommensurate lookup in the shader hides the repeat.
export function stapleTile() {
  const size = 512, n = size*size, rng = random(891230)
  const field = new Float32Array(n)
  const data = new Uint8Array(n * 4)
  const at = (x, y) => (x & 511) + (y & 511) * size
  for (let i = 0; i < 35000; i++) {
    const x = rng() * size, y = rng() * size
    const angle = .31 * Math.cos(x*.03682 + y*.02454) + (rng()-.5) * (i%3 ? .86 : 3.3)
    const c = Math.cos(angle), s = Math.sin(angle)
    const radius = 4 + 46 * rng()**2, arc = (rng()-.5) * .23
    const shade = (rng()-.5) * 2
    for (let j = 0; j < radius; j++) {
      const t = j / radius, delta = arc * j * (1 - t)
      const u = x + c*j - s*delta, v = y + s*j + c*delta
      const a = Math.floor(u), b = Math.floor(v), f = u-a, g = v-b
      const h = shade * t * (1-t) * 4
      field[at(a,b)] += h*(1-f)*(1-g)
      field[at(a+1,b)] += h*f*(1-g)
      field[at(a,b+1)] += h*(1-f)*g
      field[at(a+1,b+1)] += h*f*g
    }
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = at(x,y)
    data[4*i] = byte(.5 + .24 * (field[at(x-1,y)] - field[at(x+1,y)]))
    data[4*i+1] = byte(.5 + .24 * (field[at(x,y-1)] - field[at(x,y+1)]))
    data[4*i+2] = byte(.5 + .35 * field[i])
    data[4*i+3] = byte(rng())
  }
  return tile(data, size, 'Carded staples')
}
