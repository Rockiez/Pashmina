// Deterministic CPU-only inputs. The cache worker and the synchronous
// generator call the same code, with independent state and no GPU imports.
export const size=1024
const mask=size-1
export const MEAN_COVERAGE = .0745031

export function generator(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
}

// Smooth interpolation on a periodic, power-of-two lattice lets the yarns
// vary slowly along their length and quickly across their width.
export function field(random, columns, rows) {
  // A single typed write per knot, in the original PRNG order.
  const knots=new Float32Array(columns*rows)
  for(let i=0;i<knots.length;i++)knots[i]=random()*2-1
  return (u, v) => {
    const x = u * columns / size, y = v * rows / size
    const i = Math.floor(x), j = Math.floor(y)
    const a = i & (columns - 1), b = (i + 1) & (columns - 1)
    const c = (j & (rows - 1)) * columns, d = ((j + 1) & (rows - 1)) * columns
    const s = (x - i) ** 2 * (3 - 2 * (x - i))
    const t = (y - j) ** 2 * (3 - 2 * (y - j))
    const lo = knots[c + a] * (1 - s) + knots[c + b] * s
    const hi = knots[d + a] * (1 - s) + knots[d + b] * s
    return lo * (1 - t) + hi * t
  }
}

// Short, uneven thickenings of the spun yarn under the brushed fibres.
// Their tapered flanks wander slightly, with no regular crossing interval.
function slubs(layer, random) {
  for (let k = 0; k < 4900; k++) {
    const across = random() < .68, x = random() * size, y = random() * size
    const length = 12 + random() ** 2 * 76, radius = .8 + random() * 1.7
    const bend = (random() - .5) * 6, strength = (random() - .5) * .63
    for (let j = 0; j < length; j++) {
      const t = j / length, taper = 4 * t * (1 - t)
      const p = (Math.floor(x) + j) & mask, mid = y + bend * taper
      for (let n = Math.ceil(mid - radius); n <= mid + radius; n++) {
        const q = n & mask, flank = 1 - ((n - mid) / radius) ** 2
        layer[across ? p * size + q : q * size + p] += strength * taper * flank * flank
      }
    }
  }
}

// Deposit subpixel, tapered, curved fibres on a torus. Each lock shares a
// direction with its neighbours. The loose ends turn further out of the nap.
function brush(layer, random, flow, drift, count, loose) {
  for (let k = 0; k < count; k++) {
    const x = random() * size, y = random() * size
    // The looser weft carries more visible ends. Most follow its lay,
    // a smaller family follows warp, and a few tips turn across a lock.
    const family=drift(x,y)
    const across=random()<.71+.25*family
    const angle=(across ? Math.PI/2 : 0)+flow(x,y)*.61+family*.34
      +(random()-.5)*(random()<(loose?.19:.06) ? Math.PI : loose?.89:.68)
    const dx = Math.cos(angle), dy = Math.sin(angle)
    const length = Math.floor((loose ? 6 : 5) + random() ** 2 * (loose ? 23 : 21))
    const curl = (random() - .5) * length * (loose ? .42 : .21)
    const kink = (random() - .5) * length * .40
    const weight = loose ? .3 + random() * .7 : random() - .5
    for (let j = 0; j < length; j++) {
      const t = j / length, taper = 4 * t * (1 - t)
      const bend = taper * (curl + kink * (t - .5))
      const along = j - length * .5
      const u = x + along * dx - bend * dy, v = y + along * dy + bend * dx
      const col = Math.floor(u), row = Math.floor(v)
      const a = col & mask, b = (col + 1) & mask
      const c = (row & mask) * size, d = ((row + 1) & mask) * size
      const r = u - col, s = v - row, value = weight * taper
      layer[c + a] += value * (1 - r) * (1 - s)
      layer[c + b] += value * r * (1 - s)
      layer[d + a] += value * (1 - r) * s
      layer[d + b] += value * r * s
    }
  }
}

// RG = tangent normal XY, B = dye and nap, A = loose fibre coverage.
export function cashmerePixels() {
  const random = generator(347721)
  const flow = field(random, 16, 32), drift = field(random, 32, 16)
  const warp = field(random, 64, 256), weft = field(random, 256, 64)
  const dye = field(random, 32, 32)
  const height = new Float32Array(size * size)
  const ends = new Float32Array(size * size)
  const data = new Uint8Array(size * size * 4)
  slubs(height, random)
  brush(height, random, flow, drift, 163840, false)
  brush(ends, random, flow, drift, 14840, true)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const direction = flow(x, y)
      const u = x + 4 * direction, v = y + 4 * drift(x, y)
      const over = .56 + .29 * direction
      const yarn = warp(u, v) * over + weft(u, v) * (1 - over)
      const coverage = 1 - Math.exp(-1.2 * ends[i])
      height[i] += .24 * yarn + .105 * (coverage - MEAN_COVERAGE)
      const tone = .36 * height[i] + .057 * yarn + .064 * dye(x, y)
      data[i * 4 + 2] = Math.round(127.5 * (1 + tone / Math.sqrt(1 + tone * tone)))
      data[i * 4 + 3] = Math.round(255 * coverage)
    }
  }
  // DataTexture rows run in increasing V. Wrap both central differences so
  // that grazing light cannot reveal a border between repeats.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const dx = .28 * (height[y * size + ((x + 1) & mask)] - height[y * size + ((x - 1) & mask)])
      const dy = .28 * (height[((y + 1) & mask) * size + x] - height[((y - 1) & mask) * size + x])
      const scale = 127.5 / Math.sqrt(1 + dx * dx + dy * dy)
      data[i * 4] = Math.round(127.5 - scale * dx)
      data[i * 4 + 1] = Math.round(127.5 - scale * dy)
    }
  }
  return data
}

// A footprint contains many 15 µm fibres in all but the closest shot.
// Each mark below records an aggregate of neighbouring fibres following
// a common lay. Individual fine fibres keep their own scale in strandFilter.
// R is the projected tuft area, GB the signed tangential height gradient,
// A the fraction of that area lifted towards the loose end of the tuft.
const index=(x,y)=>(x&mask)+(y&mask)*size
const byte=x=>Math.max(0,Math.min(255,Math.round(x*255)))
export function groomField(){
  const rand=generator(390137),flow=field(rand,8,8),comb=field(rand,32,16)
  const mass=new Float32Array(size*size),ends=new Float32Array(size*size)
  function put(i,d,h){
    mass[i]+=d
    ends[i]+=d*h
  }
  // Short curved families have staggered roots and different tip heights.
  // Deposit the area of each tapered segment bilinearly over a torus.
  for(let lock=0;lock<11740;lock++){
    const x=rand()*size,y=rand()*size
    const turn=flow(x,y)*.63+comb(x,y)*.37
    const angle=turn+(rand()-.5)*.78+(rand()<.13?Math.PI*.46:0)
    const len=12+rand()**1.46*36,bow=(rand()-.5)*.32,drift=(rand()-.5)*.18
    const count=3+Math.floor(5*rand()),rise=rand()**1.3
    const side=rand()<.73?1:-1
    for(let strand=0;strand<count;strand++){
      const loose=strand===0
      const a=angle+(rand()-.5)*(loose?1.23:.29)
      const dx=-Math.sin(a),dy=Math.cos(a)
      const reach=len*(.51+rand()*.73),curl=bow+(rand()-.5)*(loose?.45:.15)
      const off=(rand()-.5)*4.25,root=(rand()-.5)*.38*reach
      const bend=(.32+rand()*.45)*(loose?1.7:1),phase=rand()*5
      const strength=(.46+rand()*.58)*(loose?.7:1)
      const height=rise*.64+rand()*.24+(loose?.21:0)
      const steps=Math.ceil(reach*1.18)
      for(let j=0;j<steps;j++){
        const t=(j+.5)/steps,z=t-.5,arc=4*t*(1-t)
        const u=side*z*reach+root
        const v=off+arc*((curl+drift*z)*reach+bend*Math.sin(phase+9*t))
        const px=x+dx*u+dy*v,py=y+dy*u-dx*v
        const i=Math.floor(px),k=Math.floor(py),lx=px-i,ly=py-k
        const d=strength*arc*reach/steps,h=height*(.28+.72*t)
        put(index(i,k),d*(1-lx)*(1-ly),h)
        put(index(i+1,k),d*lx*(1-ly),h)
        put(index(i,k+1),d*(1-lx)*ly,h)
        put(index(i+1,k+1),d*lx*ly,h)
      }
    }
  }
  const data=new Uint8Array(4*size*size),height=new Float32Array(size*size)
  let cover=0,lift=0
  for(let i=0;i<height.length;i++){
    const m=mass[i],area=-Math.expm1(-m)
    const up=area*ends[i]/Math.max(.0001,m)
    height[i]=area*.39+up*.87
    data[i*4]=byte(area)
    data[i*4+3]=byte(up*1.4)
    cover+=data[i*4]
    lift+=data[i*4+3]
  }
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const k=4*index(x,y)
    const dx=height[index(x-1,y)]-height[index(x+1,y)]
    const dy=height[index(x,y-1)]-height[index(x,y+1)]
    data[k+1]=byte(.5+.5*dx)
    data[k+2]=byte(.5+.5*dy)
  }
  return {data,cover:cover/(255*size*size),lift:lift/(255*size*size)}
}
