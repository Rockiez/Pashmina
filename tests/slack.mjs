import assert from 'node:assert/strict'
import { readFileSync,writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { BufferAttribute,BufferGeometry,PlaneGeometry } from 'three/webgpu'
import { attachSlack,projectedSlack } from '../src/crease-weights.js'
import { border } from '../src/border.js'
import { Brush } from '../src/brush.js'
import { poseAtTime } from '../src/timing.js'
import { LENGTH, WIDTH } from '../materials/cashmere/dimensions.js'
import { slackWasm } from '../src/slack-wasm.js'

function attach(source,nx,ny,mode,fine){
  const count=fine?.count??(nx+1)*(ny+1)
  const vertices=2*count+(fine?7*fine.rim.length:3*(2*nx+2*ny))
  const shell=new BufferGeometry()
  shell.setAttribute('position',new BufferAttribute(new Float32Array(3*vertices),3))
  const update=attachSlack(shell,source,nx,ny,count,fine,mode)
  const attr=shell.attributes.slack
  assert(attr.normalized&&attr.itemSize===4)
  return {update,attr,bytes:attr.array}
}

// Replacing or resizing a view must never reuse stale coordinates. Unsupported
// inputs retain the reference's numeric conversion, including out-of-range taps.
function fixture(nx,ny,mode){
  const source=new BufferGeometry(),n=3*(nx+1)*(ny+1)
  const p=new Float32Array(n+7).subarray(5,5+n)
  source.setAttribute('position',new BufferAttribute(p,3))
  const {update,attr,bytes}=attach(source,nx,ny,mode)
  const gold=new Uint8Array(4*n/3)
  function check(input,backend,fallbacks){
    source.attributes.position.array=input
    projectedSlack(input,nx,ny,gold)
    const version=attr.version
    update()
    assert.equal(update.backend,backend)
    assert.equal(update.fallbacks,fallbacks)
    assert.equal(attr.version,version+1)
    assert.deepEqual(bytes.subarray(0,gold.length),gold)
    assert.deepEqual(bytes.subarray(gold.length,2*gold.length),gold)
    assert(bytes.subarray(2*gold.length).every(v=>v===0))
  }
  return {p,check,update}
}

for(const [nx,ny] of [[1,1],[2,7],[7,2],[28,19]]){
  const {p,check,update}=fixture(nx,ny)
  assert.throws(()=>{update.backend='js'},TypeError)
  assert.throws(()=>{update.fallbacks=9},TypeError)
  check(p,'wasm',0)
  for(let i=0;i<p.length;i++)p[i]=.02*Math.sin(i)
  check(p,'wasm',0)
  check(p.subarray(3),'js',1)
  check(new Float32Array(p.length+3),'js',2)
  check(Float64Array.from(p,x=>x+1e-11),'js',3)
  check(p.slice().reverse(),'wasm',3)
  for(const x of [3.4028234e38,-3.4028234e38,NaN,Infinity,-Infinity]){
    p[0]=x
    check(p,'wasm',3)
  }
}
// Probe the two neighbouring Float32 positions around every byte boundary.
// Invert the compression curve, then round only at the actual input format.
{
  const {p,check}=fixture(1,1)
  const bits=new Uint32Array(p.buffer,p.byteOffset,p.length)
  p[7]=p[10]=WIDTH
  for(let i=0;i<255;i++){
    const t=i+.5,compression=.0125*Math.sqrt(t/(255-t))
    p[3]=LENGTH*Math.sqrt(1-compression)
    const centre=bits[3]
    for(const d of [-1,0,1]){
      bits[3]=bits[9]=centre+d
      check(p,'wasm',0)
    }
  }
}
for(const [nx,ny] of [[0,0],[0,4],[4,0]]){
  const {check,p}=fixture(nx,ny)
  check(p,'js',1)
}

// Simulate the explicit opt-out, a missing runtime, and a trap after initialization.
const runtime=globalThis.WebAssembly
try{
  globalThis.location={search:'?strain=js'}
  const optedOut=fixture(4,2,'js')
  optedOut.check(optedOut.p,'js',0)
  // A host query string cannot silently change the library default.
  const isolated=fixture(4,2)
  isolated.check(isolated.p,'wasm',0)
  const explicit=fixture(4,2,'wasm')
  explicit.check(explicit.p,'wasm',0)
  delete globalThis.location
  globalThis.WebAssembly=undefined
  const unsupported=fixture(4,2)
  unsupported.check(unsupported.p,'js',1)
  globalThis.WebAssembly={Instance:class{
    constructor(mod,imports){
      const instance=new runtime.Instance(mod,imports)
      this.exports={...instance.exports,evaluate(){throw new runtime.RuntimeError('test trap')}}
    }
  }}
  const trapped=fixture(4,2)
  assert.equal(trapped.update.backend,'wasm')
  trapped.check(trapped.p,'js',1)
  trapped.p.fill(8,0,3)
  trapped.check(trapped.p,'js',2)
}finally{
  globalThis.WebAssembly=runtime
  delete globalThis.location
}

// --loop reproduces the six input series in performance-audit/stretch.py.
// Time the complete attribute update, including the original border extension
// and reverse skin copy. Exclude motion, contact generation and byte checks.
const motion=readFileSync(new URL('../public/wind.wasm',import.meta.url))
const {instance:{exports:wind}}=await WebAssembly.instantiate(
  motion,{env:{abort(){throw Error('Wind aborted')}}})
const full=process.argv.includes('--loop')
const series=[
  ['hero',1800,0,0],['micro',1800,0,1],['flight',1800,1,0],
  ['blend',300,1/3,1/3],['stroke',360,0,0],['portrait',300,0,1]
]
const addr=wind.__new(12*217*105,1)
const groups=[]
function stats(values){
  const sorted=values.toSorted((a,b)=>a-b)
  const percentile=q=>sorted[Math.ceil(sorted.length*q)-1]
  const mean=values.reduce((a,b)=>a+b,0)/values.length
  return {mean,p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),max:sorted.at(-1)}
}
let frames=0,mainBytes=0,allBytes=0
for(const [name,total,flight,detail] of series){
  const [nx,ny]=name==='portrait'?[144,72]:[216,104]
  const n=(nx+1)*(ny+1),p=new Float32Array(wind.memory.buffer,addr,3*n)
  const source=new PlaneGeometry(1,1,nx,ny)
  source.setAttribute('position',new BufferAttribute(p,3))
  const fine=border(source,nx,ny,{thickness:new Float32Array(n)})
  const js=attach(source,nx,ny,'js',fine),wasm=attach(source,nx,ny,'wasm',fine)
  const brush=new Brush(nx,ny),touch=name==='stroke'
  const count=full?total:12
  const timings={js:[],wasm:[]}
  let touchFrames=0
  function run(path){
    const start=performance.now()
    path.update()
    const elapsed=performance.now()-start
    assert.equal(path.update.backend,path===js?'js':'wasm')
    assert.equal(path.update.fallbacks,0)
    return elapsed
  }
  for(let i=full?-40:0;i<count;i++){
    const t=touch?i/60:30*i/count
    wind.shape(addr,nx,ny,poseAtTime(t),flight,detail)
    if(touch&&i>=0){
      if(i%120<68)brush.stroke({
        uv:{x:.5+.2*Math.cos(.068*i),y:.5+.27*Math.sin(.075*i)},back:!!(Math.floor(i/120)%2)
      },.005*Math.cos(.06*i),.006*Math.sin(.08*i),true,1/60)
      if(brush.active){
        brush.apply(1/60,p)
        touchFrames++
      }
    }
    const a=run(i&1?js:wasm),b=run(i&1?wasm:js)
    assert.deepEqual(wasm.bytes,js.bytes,name+' frame '+i)
    if(i<0)continue
    timings.js.push(i&1?a:b)
    timings.wasm.push(i&1?b:a)
    frames++
    mainBytes+=4*n
    allBytes+=wasm.bytes.length
  }
  assert(js.bytes.subarray(8*fine.count).every(v=>v===0))
  if(touch)assert(brush.height.some(x=>x!==0))
  if(full){
    const jsMs=stats(timings.js),wasmMs=stats(timings.wasm)
    groups.push({name,nx,ny,flight,detail,frames:count,touchFrames,mainBytes:4*n*count,
      allBytes:wasm.bytes.length*count,fallbacks:wasm.update.fallbacks,jsMs,wasmMs,timings})
    console.log(name,count,'mean ms, JS',jsMs.mean.toFixed(4),'WASM',wasmMs.mean.toFixed(4))
  }
}
if(full)assert.equal(mainBytes,565010400)
console.log('Slack JS/WASM byte equality, view changes and fallback OK',{frames,mainBytes,allBytes})
const report=process.argv.indexOf('--report')
if(full&&report>=0){
  const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
  writeFileSync(process.argv[report+1],JSON.stringify({
    node:process.version,platform:process.platform,arch:process.arch,windSha256:sha(motion),
    slackSha256:sha(Buffer.from(slackWasm,'base64')),frames,mainBytes,allBytes,
    mismatchedBytes:0,warmupPerGroup:40,evenFrames:'wasm then js',oddFrames:'js then wasm',
    timed:'attachSlack update including copying, border extension and reverse skin, in ms',
    jsMs:stats(groups.flatMap(g=>g.timings.js)),wasmMs:stats(groups.flatMap(g=>g.timings.wasm)),groups
  }))
}
