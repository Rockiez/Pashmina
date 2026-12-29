// The release directory is independent of local renders and saved experiments.
// Copy the assets referenced by this build, never an entire dist/ or public/.
import assert from 'node:assert/strict'
import { copyFile, mkdir, readFile, readdir, unlink } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'

const page = await readFile('dist/index.html', 'utf8')
const assets = [...page.matchAll(/(?:href|src)="\.\/(assets\/index-[\w-]+\.(?:js|css))"/g)].map(m => m[1])
assert.equal(assets.length, 2, 'Review the asset list if the entry is split')
assert(assets.some(x => x.endsWith('.css')) && assets.some(x => x.endsWith('.js')))
const extras = {
  'examples/minimal/index.html': 'examples/minimal/index.html',
  'examples/fabric/index.html': 'examples/fabric/index.html',
  'lib/index.js': 'lib/index.js',
  'lib/fabric.js': 'lib/fabric.js',
  'lib/fabric.d.ts': 'fabric.d.ts',
  'lib/cashmere.js': 'lib/cashmere.js',
  'lib/cashmere.d.ts': 'cashmere.d.ts',
  'lib/shawl.js': 'lib/shawl.js',
  'lib/shawl.d.ts': 'shawl.d.ts',
  'images/cover.webp': 'docs/images/cover.webp',
  'lib/pashmina.js': 'lib/pashmina.js',
  'lib/NOTICE.txt': 'lib/NOTICE.txt',
  'lib/index.d.ts': 'index.d.ts',
  'LICENSE': 'LICENSE',
  'THIRD_PARTY_NOTICES.md': 'THIRD_PARTY_NOTICES.md'
}
async function copy(from, to) {
  await mkdir(dirname(to), { recursive: true })
  await copyFile(from, to)
}

for (const [path, source] of Object.entries(extras)) await copy(source, join('dist', path))
const routes = [
  'index.html', ...assets, 'wind.wasm', 'ltc-sheen-LICENSE.txt',
  'tests/optical-comparison.html', ...Object.keys(extras)
]
for (const path of routes) await copy(join('dist', path), join('site', path))
const published = await readdir('site', { recursive: true, withFileTypes: true })
const unexpected = published.filter(entry => !entry.isDirectory())
  .map(entry => relative('site', join(entry.parentPath, entry.name)).replaceAll('\\','/'))
  .filter(path => !routes.includes(path))
for (const name of unexpected) {
  // Only remove previously generated, hashed entry points. Leave unknown files alone.
  if (!/^assets\/index-[\w-]+\.(?:js|css)$/.test(name)) throw Error('Unexpected file in site/ ' + name)
  await unlink(join('site', name))
}
console.log('Pages', routes.length, 'files')
