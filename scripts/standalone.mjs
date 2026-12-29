import { banner } from './notices.mjs'
import { join } from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const read = file => readFileSync(file,'utf8')
const wasm=readFileSync('dist/wind.wasm').toString('base64')
const html=read('dist/index.html')
  // Strip the links to the separately built interactive studies.
  .replace(/\s*<a class="study-link"[^>]*>[^<]*<\/a>/g,'')
  .replace(/<script type="module"[^>]+src="([^"]+)"><\/script>/,(_,src)=>
    '<script type="application/octet-stream" id="embedded-wind">data:application/wasm;base64,'+wasm+'</script>\n'+
    '<script type="module">\n'+banner()+
    read(join('dist',src)).replaceAll('</script','<\\/script')+'\n</script>')
  .replace(/<link rel="stylesheet"[^>]+href="([^"]+)">/,(_,src)=>'<style>'+read(join('dist',src))+'</style>')
assert(html.includes('data:application/wasm;base64,') && html.includes('<style>'))
assert(!html.includes('src="./assets/') && !html.includes('href="./assets/'))
assert(!html.includes('class="study-link"'))
assert(html.includes('href="?sample=tufts&amp;play=1"'))
assert(html.includes('href="?film=wind&amp;frame=99&amp;play=1"'))
writeFileSync('dist/Pashmina.html',html)
const closeup=html.replace('<html ','<html data-opening="hem" ')
assert.notEqual(closeup,html)
writeFileSync('dist/Pashmina-hem.html',closeup)
const macro=closeup.replace('data-opening="hem"','data-opening="hem" data-field="15"')
assert.notEqual(macro,closeup)
writeFileSync('dist/Pashmina-15mm.html',macro)
const tufts=macro.replace('data-opening="hem"','data-opening="tufts"')
assert.notEqual(tufts,macro)
writeFileSync('dist/Pashmina-tufts.html',tufts)
