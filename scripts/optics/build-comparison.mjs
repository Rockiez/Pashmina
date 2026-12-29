import { banner } from '../notices.mjs'
import assert from 'node:assert/strict'
import { readFile,writeFile,mkdir } from 'node:fs/promises'
import { build } from 'vite'
const text=file=>readFile(file,'utf8')
const [page,css,wasm]=await Promise.all([
  text('tests/optical-comparison.html'), text('tests/optical-comparison.css'),
  readFile('dist/wind.wasm')
])
const result=await build({
  configFile:false, publicDir:false, logLevel:'error',
  build:{write:false,target:'es2022',minify:true,
    lib:{entry:'tests/optical-comparison.js',name:'Pashmina',formats:['es']}}
})
const parts=(Array.isArray(result)?result:[result]).flatMap(r=>r.output)
const chunks=parts.filter(p=>p.type==='chunk')
assert.equal(chunks.length,1,'Unexpected remote import or split worker')
const js=chunks[0].code.replaceAll('</script','<\\/script')
const script='<script id="embedded-wind" type="application/octet-stream">data:application/wasm;base64,'+
  wasm.toString('base64')+'</script>\n<script type="module">\n'+banner()+js+'\n</script>'
const inline=page.replace(/<link rel="stylesheet"[^>]+>/,()=>'<style>'+css+'</style>')
  .replace(/<script type="module" src=.*?<\/script>/,()=>script)
assert(!/<script [^>]*src=|<link .*?stylesheet|^import\s*[{"]/m.test(inline))
assert(inline.includes('data:application/wasm;base64,')&&inline.includes('WebGPU'))
await mkdir('dist/tests',{recursive:true})
await writeFile('dist/Pashmina-lab.html',inline)
const relief=inline.replace('<html ','<html data-study="relief" ')
assert.notEqual(relief,inline)
await writeFile('dist/Pashmina-relief.html',relief)
await writeFile('dist/tests/optical-comparison.html',inline.replaceAll('./Pashmina-hem.html','../'))
console.log('Offline optical comparison',Buffer.byteLength(inline),'bytes')
