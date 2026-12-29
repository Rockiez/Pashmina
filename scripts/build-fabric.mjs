import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { relative } from 'node:path'
import { build } from 'vite'
import { banner, notices } from './notices.mjs'

// This build deliberately runs before (or without) the profile compiler.
// No gallery, motion binary, coefficient pack or virtual imports are needed.
const result = await build({
  configFile: false, publicDir: false, logLevel: 'error',
  resolve: {alias: [{find: /^three$/, replacement: 'three/webgpu'}]},
  build: {
    write: false, target: 'es2022', modulePreload: false, minify: true,
    lib: {entry: 'engine/index.js', formats: ['es'], fileName: 'fabric'}
  }
})
const parts = [result].flat().flatMap(r => r.output)
assert.equal(parts.length, 1)
const [entry] = parts
assert.equal(entry.type, 'chunk')
assert.equal(entry.imports.length + entry.dynamicImports.length, 0)
for (const id of Object.keys(entry.modules)) {
  const file = relative(process.cwd(), id).replaceAll('\\', '/')
  if (file.startsWith('node_modules/')) continue
  assert.doesNotMatch(file, /^(?:src|materials|demo|assembly|examples|tests)\//, 'Profile dependency in the fabric entry')
}
assert(!entry.code.includes('data:application/wasm;base64,'))
const text = banner() + entry.code
// A complete build also exports private inter-chunk bindings. Never break
// that installed graph by overwriting one of its files on its own.
const dir=existsSync('lib/cashmere.js')?'dist/sdk':'lib'
await mkdir(dir, {recursive: true})
await writeFile(dir+'/fabric.js', text)
await writeFile(dir+'/NOTICE.txt', notices())
console.log(dir+'/fabric.js')
console.log('Standalone fabric module', Buffer.byteLength(text), 'bytes')
