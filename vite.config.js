import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

// One digest of the inputs, never a second copy of the source in the bundle.
// Cover transitive JS, coefficients, embedded tables and the Three.js version.
const root=fileURLToPath(new URL('.',import.meta.url))
export function textureVersion(base=root,watch=()=>{}){
  const hash=createHash('sha256')
  const files=['src','engine','materials/cashmere'].flatMap(dir=>readdirSync(resolve(base,dir),{recursive:true})
    .filter(f=>/\.(js|json)$/.test(f)).map(f=>dir+'/'+f.replaceAll('\\','/'))).sort()
  for(const name of [...files,'package-lock.json']){
    const file=resolve(base,name)
    watch(file)
    hash.update(name+'\0').update(readFileSync(file)).update('\0')
  }
  return hash.digest('hex')
}

// The site fetches motion separately. The portable ESM embeds it so it can
// run in an arbitrary directory with no server configuration or peer imports.
export function textileAssets(embed=false){
  return {
    name:'pashmina-assets',
    resolveId(id){
      if(id==='virtual:texture-version'||id==='virtual:pashmina-motion')return '\0'+id
    },
    load(id){
      if(id==='\0virtual:texture-version')
        return 'export default '+JSON.stringify(textureVersion(root,file=>this.addWatchFile(file)))
      if(id==='\0virtual:pashmina-motion'){
        if(!embed)return "export default import.meta.env.BASE_URL+'wind.wasm'"
        const wasm=readFileSync(resolve(root,'public/wind.wasm'))
        return 'export default '+JSON.stringify('data:application/wasm;base64,'+wasm.toString('base64'))
      }
    }
  }
}

export default {
  base:'./',
  plugins:[textileAssets()],
  // Local dist can also hold archived films. The Pages build copies only
  // the current entry's assets to an independent directory.
  build:{emptyOutDir:false,modulePreload:false}
}
