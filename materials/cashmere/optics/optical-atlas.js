import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from 'three/webgpu'
import { float, texture, vec2 } from 'three/tsl'

import { halfTable } from './half-table.js'
import layerTable from './layer-table.json' with { type:'json' }
import { tileSize,layerLayout } from './transport.js'
import average from './average-table.json' with { type:'json' }
import balance from './balance-table.json' with { type:'json' }
import { plyAtlas,plyLayout } from './ply-data.js'
import { writeStrands } from './brushed-strands.js'
import { writeWaveAtlas } from './wave-data.js'
import { writeDiffractionAtlas } from './diffraction-data.js'

// Shared, linear data. All addresses refer to texel centres in integer
// space. There is no mip chain across tables. Each periodic image has a
// duplicate border, each nonperiodic argument is clamped to its own extent.
export const ATLAS_WIDTH=2048, ATLAS_HEIGHT=840
export const GAUGE=512
let resource,filled=false
export function opticalAtlas(pixels){
  if(resource)return resource
  const data=pixels??new Uint16Array(ATLAS_WIDTH*ATLAS_HEIGHT*4)
  const map=new DataTexture(data,ATLAS_WIDTH,ATLAS_HEIGHT,RGBAFormat,HalfFloatType)
  map.generateMipmaps=false
  map.magFilter=map.minFilter=LinearFilter
  map.name='Pashmina · ply, twill, angular statistics, diffraction'
  map.needsUpdate=true
  resource=map
  return map
}
const installed=new Set()
export function prepareAtlas(optics,pixels){
  if(!optics?.active)return 0
  // A verified snapshot already includes placeGeometry's calibrated gutter.
  // Only seed a fresh document. The study viewer adds blocks incrementally.
  const restore=!resource&&pixels instanceof Uint16Array&&pixels.length===ATLAS_WIDTH*ATLAS_HEIGHT*4
  const start=performance.now(),map=opticalAtlas(restore?pixels:undefined),data=map.image.data
  if(restore)filled=true
  const block=(key,init)=>{
    if(installed.has(key))return
    if(!restore)init()
    installed.add(key)
    map.needsUpdate=true
  }
  const put=(x,y,w,h,src)=>{
    if(src.length!==4*w*h||x+w>ATLAS_WIDTH||y+h>ATLAS_HEIGHT)throw Error('Invalid weave data extent')
    for(let i=0;i<h;i++)data.set(src.subarray(i*w*4,(i+1)*w*4),((y+i)*ATLAS_WIDTH+x)*4)
  }
  block('layers',()=>{
    if(layerTable.version!==1||Object.keys(layerLayout).some(k=>layerLayout[k]!==layerTable[k]))
      throw Error('Layer response layout mismatch')
    const values=halfTable(layerTable.half)
    put(layerLayout.x,layerLayout.y,3*tileSize,tileSize,values)
  })
  if(optics.asg&&optics.table!=='storage')block('ply',()=>{
    const ply=plyAtlas()
    put(0,0,ply.width,ply.height,ply.data)
  })
  if(optics.balanced)block('balance',()=>{
    const {version,w,h,ply,half}=balance
    if(version!==1||w!==balance.nt*balance.nh||w>1024||h!==87||ply!==plyLayout.sha256)throw Error('Unmatched angular integrals')
    const values=halfTable(half)
    put(0,310,w,h,values)
  })
  if(optics.asg&&optics.filtered&&!optics.direct)block('average',()=>{
    const {version,w,h,nt,na,ply,half}=average
    if(version!==2||w!==987||h!==264||nt!==47||na!==21||average.x!==780||average.y!==520||ply!==plyLayout.sha256)
      throw Error('Unmatched cross-section table')
    const values=halfTable(half)
    put(average.x,average.y,w,h,values)
  })
  if(optics.geometry)block('brushed',()=>writeStrands(data,ATLAS_WIDTH))
  if(optics.wave)block('wave',()=>writeWaveAtlas(data,ATLAS_WIDTH))
  if(optics.diffraction)block('diffraction',()=>writeDiffractionAtlas(data,ATLAS_WIDTH))
  return performance.now()-start
}
export function placeGeometry(input){
  if(filled)return
  if(input.length!==GAUGE*GAUGE*4)throw Error('Unexpected twill calibration extent')
  const map=opticalAtlas(),data=map.image.data
  for(let y=-1;y<=GAUGE;y++)for(let x=-1;x<=GAUGE;x++){
    let src=((y+GAUGE)%GAUGE*GAUGE+(x+GAUGE)%GAUGE)*4
    let dst=((y+1)*ATLAS_WIDTH+1025+x)*4
    for(let c=0;c<4;c++)data[dst+c]=DataUtils.toHalfFloat(input[src+c])
  }
  map.needsUpdate=true
  filled=true
}
export function opticsBilinear(x,y){
  return texture(opticalAtlas(),vec2(x,y).add(.5).div(vec2(ATLAS_WIDTH,ATLAS_HEIGHT))).level(0)
}
export const opticsLookup=(x,y)=>opticsBilinear(float(x).add(.5).floor(),float(y).add(.5).floor())
export function twillDetails(course){
  const at=course.div(32).fract().mul(GAUGE).sub(.5)
  return opticsBilinear(at.x.add(1025),at.y.add(1))
}
