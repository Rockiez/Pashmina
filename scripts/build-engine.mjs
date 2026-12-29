import assert from 'node:assert/strict'
import { mkdir,writeFile } from 'node:fs/promises'
import { relative } from 'node:path'
import { build } from 'vite'
import { banner,notices } from './notices.mjs'

// The material kit can be built without any film sources, the site config
// or motion compiler. Do not overwrite the linked entries of a full build.
const kit=process.argv.includes('--cashmere')
const output=kit?'dist/sdk-cashmere':'lib'
await mkdir(output,{recursive:true})
const plugins=kit?[]:[(await import('../vite.config.js')).textileAssets(true)]
const entries={fabric:'engine/index.js',cashmere:'materials/cashmere/index.js'}
if(!kit)Object.assign(entries,{shawl:'src/shawl.js',index:'src/index.js'})
// The three entries form a directed graph. The low-level renderer never
// depends on a material pack or actor. Let Rolldown share TSL nodes, class
// identities and resource caches without bundling a second copy of Three.
const groups=[
  {name:'fabric',test:/[\\/](engine|node_modules)[\\/]/,priority:3},
  {name:'cashmere',test:/[\\/]materials[\\/]cashmere[\\/]/,priority:2},
  {name:'shawl',test:/virtual:|[\\/]src[\\/](?!index\.js|player\.js)/,priority:1}
]
async function compile(entry,split=false) {
  const result=await build({
    configFile:false,publicDir:false,plugins,logLevel:'error',
    resolve:{alias:[{find:/^three$/,replacement:'three/webgpu'}]},
    build:{
      write:false,target:'es2022',modulePreload:false,minify:true,
      lib:{entry,formats:['es']},
      rolldownOptions:{
        preserveEntrySignatures:split?'allow-extension':'strict',
        output:{
          entryFileNames:'[name].js',chunkFileNames:'[name].js',
          ...(split?{codeSplitting:{includeDependenciesRecursively:false,groups}}:{})
        }
      }
    }
  })
  return [result].flat().flatMap(r=>r.output)
}

const parts=await compile(entries,true)
assert.deepEqual(parts.map(p=>p.fileName).sort(),Object.keys(entries).map(k=>k+'.js').sort())
// Retain the v0.1 drop-in, also built from the exact same sources.
if(!kit){
  const legacy=await compile({pashmina:'src/index.js'})
  assert.equal(legacy.length,1)
  assert.deepEqual(legacy[0].exports.slice().sort(),['LOOP_SECONDS','createPashmina'])
  parts.push(...legacy)
}
const parents={index:['fabric.js','shawl.js'],fabric:[],cashmere:['fabric.js'],shawl:['cashmere.js','fabric.js'],pashmina:[]}
for(const chunk of parts){
  assert.equal(chunk.type,'chunk')
  const name=chunk.fileName.slice(0,-3)
  assert.deepEqual(chunk.imports.slice().sort(),parents[name],name)
  assert.equal(chunk.dynamicImports.length,0)
  if(name==='index')assert.deepEqual(chunk.exports.slice().sort(),['LOOP_SECONDS','createPashmina'])
  assert.equal(chunk.code.includes('data:application/wasm;base64,'),name==='shawl'||name==='pashmina')
  if(name!=='pashmina')for(const id of Object.keys(chunk.modules)){
    const path=relative(process.cwd(),id).replaceAll('\\','/')
    if(name==='fabric')assert.doesNotMatch(path,/^(src|assembly|materials|demo|tests|examples)\//)
    if(name==='cashmere')assert.doesNotMatch(path,/^(src|assembly|demo|tests|examples|engine|node_modules)\//)
    if(name==='shawl')assert.doesNotMatch(path,/^(materials|engine|node_modules)\//)
  }
  const text=(name==='index'?'// MIT © Rockiez. See NOTICE.txt.\n':banner())+chunk.code
  await writeFile(output+'/'+chunk.fileName,text)
  console.log(name,Buffer.byteLength(text),'bytes')
}
await writeFile(output+'/NOTICE.txt',notices())
if(kit)console.log('Independent material kit',output)
