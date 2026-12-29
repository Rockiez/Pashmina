import assert from 'node:assert/strict'
import { uniform } from 'three/tsl'
import { pileTransport } from '../materials/cashmere/pile.js'

// Run the actual TSL arithmetic for one channel, rounding each operation
// to float32. The independent reference below uses no shader expressions.
const dye = uniform(0), density = uniform(0), view = uniform(0)
const bias=uniform(0)
const nodes = Object.entries(pileTransport(dye, density, view))
const directional = Object.entries(pileTransport(dye, density, view,bias))
const ops = {
  '+':(a,b)=>a+b, '-':(a,b)=>a-b, '*':(a,b)=>a*b, '/':(a,b)=>a/b,
  clamp:(x,a,b)=>Math.min(b,Math.max(a,x)), oneMinus:x=>1-x, negate:x=>-x,
  min:Math.min, max:Math.max, exp:Math.exp, sqrt:Math.sqrt, abs:Math.abs,
  mix:(a,b,t)=>a*(1-t)+b*t, step:(a,x)=>Number(x>=a)
}
function sample(r, packing, nv, g=0) {
  bias.value=g
  dye.value = r
  density.value = packing
  view.value = nv
  const cache = new Map()
  function read(n) {
    if (cache.has(n)) return cache.get(n)
    const value = n.value ?? ops[n.op ?? n.method](...[n.aNode,n.bNode,n.cNode].filter(Boolean).map(read))
    cache.set(n, Math.fround(value))
    return cache.get(n)
  }
  return Object.fromEntries((g?directional:nodes).map(([key,node])=>[key,read(node)]))
}

// Double an elementary sheet 27 times. A hit either reverses, continues
// or is absorbed. At a join the round trips form a geometric series.
// Track orders zero and one in parallel, with no trips allowed between them.
function stack(r, packing, nv, g=0) {
  const h = 6*packing / (Math.hypot(Math.sqrt(.12),Math.sqrt(.88)*nv) * 2**27)
  const albedo = r === 0 ? 0 : 1 / (1+(1-r)**2/(4*r))
  let clear = 1-h, oneR = h*albedo*(1-g)/2, oneT = h*albedo*(1+g)/2
  let R = oneR, T = clear + oneT
  for (let i=0; i<27; i++) {
    const pass = T*T/(1-R*R)
    R += pass*R
    T = pass
    oneR *= 1+clear*clear
    oneT *= 2*clear
    clear *= clear
  }
  return {
    reflection:R, transmission:T-clear, clear,
    multipleReflection:R-oneR, multipleTransmission:T-clear-oneT
  }
}

let cases = 0, worst = 0
for (const r of [0,.003,.01,.08,.21,.39,.66,.85,.981,.995,.999,1]) {
  for (const p of [0,1e-6,.005,.02,.07,.15,.5,.82,1,1.5,2.4,5.1]) {
    for (const v of [0,.05,.1,.35,.6,.97,1]) for(const g of [0,.09,.23,.41,.55]) {
      const actual = sample(r,p,v,g), expected = stack(r,p,v,g)
      for (const [key,value] of Object.entries(expected)) {
        const error = Math.abs(actual[key]-value)
        assert(actual[key]>=0 && error<.000005, [r,p,v,key,actual[key],value].join(' '))
        worst = Math.max(worst,error)
      }
      const {reflection:R,transmission:T,clear:B,multipleReflection:Rm,multipleTransmission:Tm} = actual
      assert(Rm<=R && Tm<=T && R+T+B<=1.000001, 'A passive slab cannot create energy')
      if (r===1) assert(Math.abs(1-R-T-B)<1e-6, 'White yarn must account for every path')
      if (p===0) assert(B===1 && R===0 && T===0, 'An empty path only transmits ballistically')
      if (r===0) assert(R===0 && T===0, 'Black fibres absorb every collision')
      cases++
    }
  }
}

const open = sample(.85,.3,1), face = sample(.85,1,1), grazing = sample(.85,1,0)
assert(open.clear>face.clear && face.clear>grazing.clear)
assert(open.multipleReflection<face.multipleReflection && face.multipleReflection<grazing.multipleReflection)
assert(face.multipleTransmission>grazing.multipleTransmission)
assert.deepEqual(sample(.85,1,-.35),sample(.85,1,.35), 'Symmetric layer viewed from either face')
assert(sample(.08,1,1).multipleReflection<face.multipleReflection*.05, 'Repeated collisions must select for dye')
const ratio = sample(.85,.01,1).multipleReflection / sample(.85,.005,1).multipleReflection
assert(ratio>3.8 && ratio<4, 'The first surviving multiple-scatter order scales quadratically in thin yarn')
const biased=sample(.85,1,1,.42)
assert.equal(biased.clear,face.clear)
assert(biased.transmission>face.transmission && biased.reflection<face.reflection)
console.log('Two-flux pile —',cases,'slabs, maximum error vs layer doubling',worst.toExponential(3))
