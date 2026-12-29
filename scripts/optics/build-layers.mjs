import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { DataUtils } from 'three/webgpu'
import { tableCell,layerLayout,tileSize as n } from '../../materials/cashmere/optics/transport.js'
const data=Buffer.alloc(3*n*n*8)
for(let k=0;k<3;k++)for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const offset=8*(x+k*n+3*n*y)
  const vector=tableCell(x,y,k)
  for(let c=0;c<4;c++)data.writeUInt16LE(DataUtils.toHalfFloat(vector[c]),offset+2*c)
}
const sha256=createHash('sha256').update(data).digest('hex')
const file={version:1,...layerLayout,sha256,half:data.toString('base64')}
writeFileSync(new URL('../../materials/cashmere/optics/layer-table.json',import.meta.url),JSON.stringify(file)+'\n')
console.log({sha256,bytes:data.length,grid:[n,n],layout:layerLayout})