import { readFileSync } from 'node:fs'

const read=file=>readFileSync(file,'utf8').replaceAll('\r\n','\n').trim()

// Retain upstream license texts with every distributable. Keep the exact
// runtime NOTICE from the installed compiler alongside its Apache license.
export function notices(){
  const vite=read('node_modules/vite/LICENSE.md')
  const core=vite.slice(0,vite.indexOf('SOFTWARE.')+'SOFTWARE.'.length)
  if(!core.includes('MIT License')||!core.endsWith('SOFTWARE.'))throw Error('Check the Vite license format')
  return [
    'Pashmina\n'+read('LICENSE'),
    'Three.js\n'+read('node_modules/three/LICENSE'),
    'Earcut 3.0.2 (bundled by Three.js)\n'+read('public/earcut-LICENSE.txt'),
    'LTC sheen data\n'+read('public/ltc-sheen-LICENSE.txt'),
    'AssemblyScript runtime\n'+read('node_modules/assemblyscript/LICENSE'),
    'AssemblyScript NOTICE\n'+read('node_modules/assemblyscript/NOTICE'),
    core,
    'Rolldown\n'+read('node_modules/rolldown/LICENSE')
  ].join('\n\n----------------------------------------\n\n')+'\n'
}

export const banner=()=> '/*!\n'+notices().replaceAll('*/','* /')+'*/\n'
