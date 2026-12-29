// Validate versioned tables and the physical layout before release.
// To record an intentionally regenerated dataset, inspect the changes and
// run 'node tests/optical-integrity.mjs --record', then run test:optics.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {opticalSettings,chooseOptics} from '../materials/cashmere/optics/config.js'
import {GAUGE,ATLAS_WIDTH as W,ATLAS_HEIGHT as H,opticalAtlas} from '../materials/cashmere/optics/optical-atlas.js'
import {strandLevels} from '../materials/cashmere/optics/brushed-strands.js'
import {waveRegion,WAVE_LAST} from '../materials/cashmere/optics/wave-data.js'
import {palette} from '../materials/cashmere/optics/pigments.js'
import {yarnHeights} from '../materials/cashmere/yarn-relief.js'
import layer from '../materials/cashmere/optics/layer-table.json' with {type:'json'}

const hash=x=>createHash('sha256').update(x).digest('hex')
const manifest='docs/optical-data.json'
const files={}
for(const id of ['ply-table','layer-table','balance-table','average-table','wave-tile','diffraction-tables','fuzz-coefficients','fuzz-flow','crossing']){
  const data=JSON.parse(readFileSync('materials/cashmere/optics/'+id+'.json','utf8'))
  const code=['rg','rgba','half','base64'].find(k=>k in data)
  const payload=code?Buffer.from(data[code],'base64'):null
  const sha256=hash(JSON.stringify(data))
  files[id]={version:data.version??data.schema??data.source,sha256}
  if(payload){
    files[id].bytes=payload.length
    files[id].payload=hash(payload)
    if(data.sha256)assert.equal(files[id].payload,data.sha256,id+' data changed')
  }
}
const blocks=[]
function block(id,x,y,w,h){
  assert(x>=0&&y>=0&&x+w<=W&&y+h<=H,id+' outside atlas')
  for(const b of blocks)assert(x+w<=b.x||y+h<=b.y||x>=b.x+b.w||y>=b.y+b.h,id+' overlaps '+b.id)
  blocks.push({id,x,y,w,h})
}
block('ply',0,0,1024,111)
block('layer',layer.x,layer.y,3*layer.size,layer.size)
block('balance',0,310,1023,87)
block('average',780,520,987,264)
block('yarns',1024,0,GAUGE+2,GAUGE+2)
block('aperture',0,772,64,64)
block('edge',64,772,128,2)
for(const [i,[x,y,n]] of strandLevels.entries())block('brush'+i,x,y,n+2,n+2)
for(let i=0;i<=WAVE_LAST;i++){
  const {w,h,x,y}=waveRegion(i)
  block('wave'+i,x,y,w+1,h+1)
}
// Fail closed to the original material when unavailable or incompatible.
const limited={textures:15,storage:0},gl={textures:16,storage:0}
const option=(extra='',experiment=false)=>opticalSettings(new URLSearchParams('optics=hybrid&'+extra),experiment)
assert.equal(option('energy=0',true).variant,'legacy')
assert.equal(option('energy=0').variant,'hybrid')
assert.equal(chooseOptics(option(),limited).variant,'legacy')
try{
  layer.version++
  const broken=chooseOptics(option(),gl)
  assert(!broken.active&&broken.reason.includes('layout mismatch'))
}finally{layer.version--}
const standard=opticalSettings()
assert(standard.hybrid&&standard.joint&&standard.filtered&&standard.pairedNoise&&!standard.diffraction)
const opts=chooseOptics(option('table=storage&diffraction=1'),gl)
assert(opts.table==='texture'&&opts.reason&&opts.active)
const gauge=yarnHeights(true)
const data=opticalAtlas().image.data
for(const x of data)assert((x&0x7c00)!==0x7c00,'Nonfinite atlas cell')
const metadata={dimensions:[W,H],format:'RGBA16F',bytes:data.byteLength,files,blocks}
if(process.argv.includes('--record'))writeFileSync(manifest,JSON.stringify(metadata,null,2)+'\n')
assert.deepEqual(metadata,JSON.parse(readFileSync(manifest,'utf8')))
if(process.argv[2]&&!process.argv.includes('--record'))
  writeFileSync(process.argv[2],JSON.stringify({metadata,palette,defaults:standard,packedSha256:hash(data)},null,2)+'\n')
console.log(blocks.length,'nonoverlapping regions,',data.byteLength,'B, 9 reference files; corruption and capability fallbacks OK')
gauge.dispose()
