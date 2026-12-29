import assert from 'node:assert/strict'
import { cashmereTile } from '../materials/cashmere/cashmere.js'
import { opticalSettings } from '../materials/cashmere/optics/config.js'
import { groomField,spunWithGroom } from '../materials/cashmere/optics/raised-nap.js'
import { reliefPairs,reliefSettings } from './relief-pairs.js'
import { pairQuery } from './optical-pairs.js'

const ground=cashmereTile(),tile=spunWithGroom(ground)
const {data,width:w,height:h,depth}=tile.image
const count=w*h
assert.equal(depth,2)
assert.equal(data.length,8*count)
assert(tile.generateMipmaps)
for(const p of ['wrapS','wrapT','anisotropy','minFilter','magFilter'])
  assert.equal(tile[p],ground[p])
assert.deepEqual(data.subarray(0,count*4),ground.image.data)
const groom=groomField()
const tufts=data.subarray(count*4)
assert.deepEqual(tufts,groom.data,'The same patch must survive reload and colour changes')
const avg=(k)=>tufts.reduce((sum,x,i)=>i%4===k?sum+x:sum,0)/(255*count)
const mean=[0,1,2,3].map(avg)
assert.equal(mean[0],tile.userData.cover)
assert.equal(mean[3],tile.userData.lift)
assert(mean[0]>.22&&mean[0]<.54)
assert(mean[3]>.06&&mean[3]<mean[0]*.6)
assert(Math.abs(mean[1]-.5)<.002&&Math.abs(mean[2]-.5)<.002,'Averaged normals must have no lean')

// Positive height on a lock, a negative gradient on its descending side.
// Check the two wrapped joins along with the interior of the field.
const at=(x,y,k=0)=>tufts[4*((x+w)%w+w*((y+h)%h))+k]/255
const height=(x,y)=>.39*at(x,y)+(.87/1.4)*at(x,y,3)
const axes=[[1,0,1],[0,1,2]]
let variance=0,across=0,along=0,distant=0,spikes=0
for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const d=at(x,y)-mean[0]
  variance+=d*d
  across+=d*(at(x+4,y)-mean[0])
  along+=d*(at(x,y+4)-mean[0])
  distant+=d*(at(x,y+48)-mean[0])
  for(const [i,j,k] of axes){
    const delta=Math.max(-1,Math.min(1,height(x-i,y-j)-height(x+i,y+j)))
    if(Math.abs(delta-(2*at(x,y,k)-1))>.014)spikes++
  }
}
const sigma=Math.sqrt(variance/count)
assert(sigma>.17&&sigma<.36)
assert(across>0&&along>1.35*across,'Short tufts should group along their lay')
assert(Math.abs(distant)<.055*variance,'A lock must end, not streak across the cloth')
assert(spikes<count*.004,'Encoded gradients must follow height, including across tile seams')
tile.dispose()

const enabled=query=>opticalSettings(new URLSearchParams(query)).surfacePile
assert(enabled('')&&enabled('optics=hybrid'))
for(const q of ['optics=legacy','optics=substrate','surfacePile=0'])assert(!enabled(q))
const pairs=reliefPairs.filter(p=>p.key==='surfacePile')
assert.deepEqual(pairs.map(p=>p.view),['fly','hero'])
for(const pair of pairs){
  for(const i of [0,1]){
    const query=pairQuery(pair,i)
    assert.equal(enabled(query),!!i)
    assert.deepEqual(reliefSettings(pair,query),{surfacePile:!!i})
  }
}
console.log('raised nap',{coverage:mean[0],lift:mean[3],sigma,across:across/variance,
  along:along/variance,distant:distant/variance,gradientOutliers:spikes})
