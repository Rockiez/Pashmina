// npm includes README variants even when "files" is set. Stage only the
// public modules and docs so a local README, film or old lib cannot leak.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const files = [
  'LICENSE', 'README.md', 'README.zh-CN.md', 'THIRD_PARTY_NOTICES.md',
  'package.json', 'index.d.ts', 'fabric.d.ts', 'cashmere.d.ts', 'shawl.d.ts',
  'lib/NOTICE.txt', 'lib/index.js', 'lib/fabric.js', 'lib/cashmere.js', 'lib/pashmina.js', 'lib/shawl.js'
]
const target = '.local/fabric/pashmina-preview.tgz'
const npm = process.env.npm_execpath
if (!npm) throw new Error('Run this script with npm run pack:preview')
const stage = await mkdtemp(join(tmpdir(), 'pashmina-preview-'))
const generated = []
try {
  await mkdir(join(stage, 'lib'))
  for (const file of files) {
    await copyFile(file, join(stage, file))
    generated.push(file)
  }
  const [archive] = JSON.parse(execFileSync(process.execPath, [npm, 'pack', '--ignore-scripts', '--json'], {
    cwd: stage, encoding:'utf8', windowsHide:true
  }))
  assert.match(archive.filename, /^[\w.-]+\.tgz$/)
  generated.push(archive.filename)
  assert.deepEqual(archive.files.map(x => x.path).sort(), files.sort())
  await mkdir('.local/fabric', {recursive:true})
  await copyFile(join(stage, archive.filename), target)
  assert.equal((await readFile(target)).length, archive.size)
  console.log(target, archive.files.length, 'files,', archive.size, 'bytes')
} finally {
  for (const file of generated) await unlink(join(stage, file))
  await rmdir(join(stage, 'lib'))
  await rmdir(stage)
}
