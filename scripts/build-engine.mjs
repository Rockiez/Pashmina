import assert from 'node:assert/strict'
import { mkdir,writeFile } from 'node:fs/promises'
import { build } from 'vite'
import { textileAssets } from '../vite.config.js'
import { banner,notices } from './notices.mjs'

const result=await build({
  configFile:false,publicDir:false,plugins:[textileAssets(true)],logLevel:'error',
  build:{
    write:false,target:'es2022',modulePreload:false,minify:true,
    lib:{entry:'src/index.js',formats:['es'],fileName:'pashmina'}
  }
})
const parts=[result].flat().flatMap(r=>r.output)
assert.equal(parts.length,1,'The public ESM must be self-contained')
const [entry]=parts
assert.equal(entry.type,'chunk')
assert.equal(entry.imports.length+entry.dynamicImports.length,0)
assert.deepEqual([...entry.exports].sort(),['LOOP_SECONDS','createPashmina'])
assert(entry.code.includes('data:application/wasm;base64,'))
const text=banner()+entry.code
await mkdir('lib',{recursive:true})
await writeFile('lib/pashmina.js',text)
await writeFile('lib/NOTICE.txt',notices())
console.log('Pashmina browser module',Buffer.byteLength(text),'bytes')
