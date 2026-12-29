import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { createPashmina, LOOP_SECONDS } from '@rockiez/pashmina'
import { notices } from '../scripts/notices.mjs'

assert.equal(LOOP_SECONDS, 30)
await assert.rejects(createPashmina(null), /HTML canvas/)
const text = path => readFile(path, 'utf8')
const module = await text('lib/pashmina.js')
assert.equal(await text('lib/NOTICE.txt'), notices())
assert(module.includes(notices()))
const wind = await readFile('public/wind.wasm')
assert(WebAssembly.validate(wind))
assert(module.includes('data:application/wasm;base64,' + wind.toString('base64')))
for (const path of ['site/lib/pashmina.js','dist/lib/pashmina.js']) {
  assert.equal((await text(path)) === module, true, 'Mismatched module in ' + path)
}
assert.equal((await readFile('site/wind.wasm')).equals(wind), true)
assert.match(await text('site/examples/minimal/index.html'), /import\('\.\.\/\.\.\/lib\/pashmina\.js'\)/)
assert.equal((await text('site/tests/optical-comparison.html')).includes('Pashmina-hem.html'), false)
assert.equal((await text('dist/Pashmina-lab.html')).includes('Pashmina-hem.html'), true)
assert.equal(await text('site/lib/index.d.ts'), await text('index.d.ts'))
assert.equal((await text('site/lib/NOTICE.txt')), notices())

// A new entry point must not quietly depend on the showcase's DOM or URLs.
for (const file of await readdir('src', { recursive: true })) {
  if (!file.endsWith('.js') || file === 'slack-wasm.js') continue
  const code = await text('src/' + file)
  assert.doesNotMatch(code, /\b(?:location\.search|document\.(?:getElementById|querySelector|body))\b/, file)
  assert.doesNotMatch(code, /(?:from\s*|import\()['"][^'"]*(?:\/demo\/|\/tests\/)/, file)
}
console.log('Library exports, license texts, WASM payload, demo boundary and deployment copies verified.')
