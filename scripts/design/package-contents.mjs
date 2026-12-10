// Check the exact files the app and Reader will load, separately from the network startup gate.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const app = process.argv[2]
if (!app?.endsWith('.app')) throw Error('Pass the candidate Worldview.app path.')
const root = fileURLToPath(new URL('../../', import.meta.url))
const base = join(resolve(app), 'Contents/Resources/app')
async function* files(folder, relative = '') {
  for (const entry of await readdir(join(folder, relative), {withFileTypes:true})) {
    const path = join(relative, entry.name)
    if (entry.isDirectory()) yield* files(folder, path)
    else if (entry.isFile() && entry.name !== '.DS_Store') yield path
  }
}
async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
const counts = {}
for (const area of ['dist', 'server', 'src', 'extensions/worldview-reader']) {
  const source = area === 'dist' && process.argv[3] ? resolve(process.argv[3]) : join(root, area), packaged = join(base, area === 'dist' ? '' : 'runtime', area)
  const expected = new Set()
  for await (const path of files(source)) {
    expected.add(path)
    const [a, b] = await Promise.all([digest(join(source, path)), digest(join(packaged, path))])
    assert.equal(b, a, 'Packaged file differs from checkout: ' + join(area, path))
  }
  for await (const path of files(packaged)) assert.ok(expected.has(path), 'Unexpected packaged file: ' + join(area, path))
  counts[area] = expected.size
}
for (const file of ['package.json', 'electron/main.cjs', 'runtime/scripts/desktop/server.mjs']) {
  const source = file === 'package.json' ? 'electron/package.json' : file.replace(/^runtime\//, '')
  if (file === 'package.json') {
    assert.equal(JSON.parse(await readFile(join(base, file))).version, JSON.parse(await readFile(join(root, source))).version)
  } else assert.equal(await digest(join(base, file)), await digest(join(root, source)))
}
console.log(JSON.stringify({ desktop: JSON.parse(await readFile(join(base, 'package.json'))).version, reader: JSON.parse(await readFile(join(base, 'runtime/extensions/worldview-reader/manifest.json'))).version, matchingFiles: counts }, null, 2))
