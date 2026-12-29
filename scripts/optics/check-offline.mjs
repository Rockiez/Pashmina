// Verify the dependency closure of the offline pages. Optionally stage
// additional copies with all HTTP subrequests blocked for browser QA.
// node scripts/optics/check-offline.mjs [staging-directory] [Pashmina-plates.html]
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join,resolve,basename} from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const [dest,plates]=process.argv.slice(2)
const csp=`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; base-uri 'none'; connect-src data:; img-src data: blob:; style-src 'unsafe-inline'; worker-src blob: data:">`
const wasm=readFileSync('public/wind.wasm')
const pages=['Pashmina','Pashmina-hem','Pashmina-15mm','Pashmina-tufts','Pashmina-lab','Pashmina-relief'].map(v=>'dist/'+v+'.html')
if(plates)pages.push(plates)
if(dest)mkdirSync(dest,{recursive:true})
for(const src of pages){
  const html=readFileSync(src,'utf8')
  assert(html.includes('<head>')&&html.includes('<style>'))
  assert(!/<script [^>]*src=|<link [^>]*href="[^d]|(?:^|\n)\s*import\s+(?:.*?\sfrom\s*)?["']|class="study-link"/.test(html),src)
  if(src!==plates){
    const found=html.match(/data:application\/wasm;base64,([A-Za-z0-9+/=]+)/)
    assert(found&&Buffer.from(found[1],'base64').equals(wasm),src)
    assert(html.includes('WebGPU')&&html.includes('data:application/wasm;base64,'))
  }else assert(html.includes('data:image/png;base64,'))
  if(dest){
    const target=join(dest,basename(src))
    assert.notEqual(resolve(target),resolve(src))
    writeFileSync(target,html.replace('<head>','<head>'+csp))
  }
  console.log(basename(src),Buffer.byteLength(html),createHash('sha256').update(html).digest('hex'))
}
