import assert from 'node:assert/strict'
import { textureVersion } from '../vite.config.js'
import { describeImage, fromImage, studyImages } from '../src/texture-images.js'
import { imageDigest, presetKey, recipe, slots, textureKey } from '../src/texture-record.js'
import { chooseOptics, opticalSettings } from '../materials/cashmere/optics/config.js'
import { opticalAtlas, ATLAS_WIDTH } from '../materials/cashmere/optics/optical-atlas.js'
import { halfTable } from '../materials/cashmere/optics/half-table.js'
import { cashmereTile, shawlMap, yarnStructure } from '../materials/cashmere/cashmere.js'
import { loftMap, motifPixels } from '../materials/cashmere/loft.js'
import { sheenTable } from '../materials/cashmere/sheen.js'
import { apertureMap } from '../materials/cashmere/aperture.js'
import { creasedVariation } from '../materials/cashmere/optics/crease-relief.js'
import { spunWithGroom } from '../materials/cashmere/optics/raised-nap.js'
import { yarnHeights } from '../materials/cashmere/yarn-relief.js'

const halfWords=Uint16Array.of(0,1,1023,0x3c00,0x8000,0x7c00,0xffff)
const words=Buffer.alloc(halfWords.byteLength)
halfWords.forEach((v,i)=>words.writeUInt16LE(v,2*i))
assert.deepEqual(halfTable(words.toString('base64')),halfWords)
assert.throws(()=>halfTable('AA=='),/Truncated/)
const watched=[]
const build=textureVersion(undefined,file=>watched.push(file.replaceAll('\\','/')))
for(const source of ['package-lock.json','materials/cashmere/cashmere.js','materials/cashmere/optics/ply-data.js',
    'src/kani.js','materials/cashmere/optics/average-table.json','materials/cashmere/optics/optical-atlas.js','src/texture-images.js']){
  assert(watched.some(file=>file.endsWith('/'+source)),source)
}
const request=opticalSettings(),defaults=recipe(request)
const withOptions=s=>recipe(opticalSettings(new URLSearchParams(s)))
for(const s of ['geometry=0','surfacePile=0','optics=legacy','coat=none'])assert.equal(withOptions(s),undefined)
for(const s of ['wave=0','lighting=daylight','table=storage','diffraction=1','folds=sparse','softCreases=0'])
  assert.notDeepEqual(withOptions(s),defaults)
assert.deepEqual(withOptions('sample=fly&color=blue&mm=15&frame=3'),defaults)
const mask=Uint8ClampedArray.of(33,66,99,255,24,11,55,255)
let calls=0
const canvas={width:2,height:1,getContext(){return {getImageData(){calls++;return {data:mask}}}}}
const motif={image:canvas}
const pixels=motifPixels(motif)
const args=[build,defaults,false,['188','test',1]]
const preset=await presetKey(...args)
const key=await textureKey(preset,canvas,mask)
for(const [i,value] of [[0,build+'!'],[1,withOptions('wave=0')],[2,true],[3,['188','test',0]]]){
  assert.notEqual(await presetKey(...args.with(i,value)),preset)
}
assert.notEqual(await textureKey(preset,{width:1,height:2},mask),key)
assert.notEqual(await textureKey(preset,canvas,mask.with(1,65)),key)
const limits={api:'WebGPU',textures:16,storage:8}
assert.equal(chooseOptics(request,limits).variant,'hybrid')
const atlas=opticalAtlas()
// The gauge is packed only after yarnHeights. A pre-calibration snapshot is incomplete.
const row=()=>atlas.image.data.slice(1024*4,(1024+514)*4)
const initial=row()
const crease=creasedVariation(shawlMap()).map
const spun=spunWithGroom(cashmereTile()),sheen=sheenTable()
const relief=yarnHeights(true,false),aperture=apertureMap(512,true)
assert.notDeepEqual(row(),initial)
assert.deepEqual(row().slice(0,4),row().slice(512*4,513*4))
assert.deepEqual(row().slice(-4),row().slice(4,8))
assert.deepEqual(row(),atlas.image.data.slice((512*ATLAS_WIDTH+1024)*4,(512*ATLAS_WIDTH+1024+514)*4))

for(const mobile of [false,true]){
  const inputs={mask:pixels}
  const loft=loftMap(motif,mobile,inputs)
  const structure=yarnStructure(mobile,loft)
  const maps={atlas,crease,spun,sheen,loft,structure,relief,aperture}
  const images=Object.fromEntries(slots.map(id=>[id,describeImage(maps[id])]))
  images.loft.counts=inputs.counts
  const bytes=slots.reduce((s,id)=>s+images[id].data.byteLength,0)
  assert.equal(bytes,mobile?42638336:52370432)
  const checksum=await imageDigest(images,key,mobile)
  assert(checksum)
  const stored=structuredClone(images)
  assert.equal(await imageDigest(stored,key,mobile),checksum)
  stored.loft.counts[0]^=1
  assert.notEqual(await imageDigest(stored,key,mobile),checksum)
  stored.loft.counts[0]^=1
  assert.equal(await imageDigest(stored,key,!mobile),null)
  for(const id of slots){
    const original=maps[id],restored=fromImage(stored[id])
    assert.notEqual(original.source,restored.source)
    assert.notEqual(original.userData,restored.userData)
    assert.equal(original.constructor,restored.constructor)
    assert(restored.version>0)
    assert.deepEqual(describeImage(restored),describeImage(original))
    restored.dispose()
  }
  stored.atlas.data[1024*4]^=1
  assert.notEqual(await imageDigest(stored,key,mobile),checksum)
  stored.atlas.data[1024*4]^=1
  stored.relief.userData.pivot+=.001
  assert.notEqual(await imageDigest(stored,key,mobile),checksum)
  stored.relief.userData.pivot=images.relief.userData.pivot
  stored.spun.properties.minFilter=0
  assert.notEqual(await imageDigest(stored,key,mobile),checksum)
  stored.spun.properties.minFilter=images.spun.properties.minFilter
  assert.equal(await imageDigest(stored,key,mobile),checksum)
  stored.spun.depth=1
  assert.equal(await imageDigest(stored,key,mobile),null)
  stored.spun.depth=2
  stored.relief.data=new Uint8Array(stored.relief.data.buffer)
  assert.equal(await imageDigest(stored,key,mobile),null)
  console.log(mobile?'mobile':'desktop',bytes,'bytes, all slots, sampler fields, means and gutters verified')
  // A different inlay on half the fabric changes lock coverage and the
  // neighbouring roughness. Compare against a fresh, independent bake.
  const updated=mask.with(1,241)
  const after=loftMap(motif,mobile,{mask:updated,previous:images})
  const rebuilt=loftMap(motif,mobile,{mask:updated})
  assert.notDeepEqual(after.image.data,loft.image.data)
  assert.deepEqual(after.image.data,rebuilt.image.data)
  const changed=yarnStructure(mobile,after,images)
  assert.notDeepEqual(changed.image.data,structure.image.data)
  assert.deepEqual(changed.image.data,yarnStructure(mobile,rebuilt).image.data)
  assert.equal(await imageDigest(images,key,mobile),checksum)
}
assert.equal(calls,1)
const share=studyImages()
const first=share('aperture',()=>apertureMap(512,true),true)
const other=share('aperture',()=>assert.fail('unnecessary regeneration'),true)
assert.equal(first.image.data,other.image.data)
assert.notEqual(first.source,other.source)
first.dispose()
assert.notDeepEqual(share('aperture',()=>apertureMap(512,false),false).image.data,other.image.data)
const independent=await import('../materials/cashmere/optics/optical-atlas.js?warm')
const copy=atlas.image.data.slice()
independent.prepareAtlas(request,copy)
assert.equal(independent.opticalAtlas().image.data,copy)
independent.placeGeometry(new Float32Array(512*512*4))
assert.deepEqual(copy,atlas.image.data)
console.log('Study isolation, key invalidation, corruption rejection and atlas reuse passed')
