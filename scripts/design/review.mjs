// Run the design review against a disposable database and a fresh Electron profile.
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { arch, platform, release, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { once } from 'node:events'
import electron from 'electron'
import { seedFixture } from './fixture.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const fixtureOnly = process.argv.includes('--fixture-only')
const screens = process.argv.includes('--screens')
const target = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) || join(root, 'dist'))
const packaged = target.endsWith('.app') ? join(target, 'Contents/Resources/app') : null
const runtime = packaged ? join(packaged, 'runtime') : root
const dist = packaged ? join(packaged, 'dist') : target
const node = packaged ? join(runtime, 'node/bin/node') : process.execPath
if (!fixtureOnly) await stat(join(dist, 'index.html'))
const work = await mkdtemp(join(tmpdir(), 'worldview-design-'))
const evidenceRoot = join(root, 'data', 'design-review')
let service
async function runReview() {
  const { openWorldDb } = await import(pathToFileURL(join(runtime, 'server/worldDb.ts')).href)
  const { SqliteCrmStore } = await import(pathToFileURL(join(runtime, 'server/crmStore.ts')).href)
  const db = openWorldDb(join(work, 'world.sqlite'))
  let fixture
  try { fixture = seedFixture(db, SqliteCrmStore) } finally { db.close() }
  if (screens) {
    // Pin one lookup locally so the stored spelling and reload do not depend on a remote dictionary.
    const { DatabaseSync } = await import('node:sqlite')
    const dictionary = new DatabaseSync(join(work, 'dictionary.sqlite'))
    try {
      dictionary.exec('CREATE TABLE senses(lang TEXT,term TEXT,definition TEXT,PRIMARY KEY(lang,term))')
      dictionary.prepare('INSERT INTO senses VALUES(?,?,?)').run('mn','гэр',JSON.stringify([{ pos:'noun', meaning:'home' }]))
    } finally { dictionary.close() }
  }
  if (fixtureOnly) {
    console.log(JSON.stringify(fixture))
    return
  }
  service = spawn(node, [join(runtime, 'scripts/desktop/server.mjs'), '--workspace', work, '--dist', dist, '--port', '0'], {
    stdio: ['ignore', 'pipe', 'inherit'], env: { PATH: process.env.PATH, AI_PROVIDER: 'none' },
  })
  const lines = createInterface({ input: service.stdout })
  const ready = await Promise.race([
    once(lines, 'line').then(([line]) => JSON.parse(line)),
    once(service, 'exit').then(([code]) => { throw new Error('Review service exited before startup (' + code + ')') }),
  ])
  lines.close()
  if (!ready.worldviewDesktopReady || new URL(ready.url).hostname !== '127.0.0.1') throw new Error('Invalid review service')
  await mkdir(evidenceRoot, { recursive: true })
  const evidence = await mkdtemp(join(evidenceRoot, 'run-'))
  await writeFile(join(evidence, 'fixture.json'), JSON.stringify({ ...fixture, target, platform: platform(), osVersion: release(), arch: arch(), node: process.version }, null, 2))
  const browser = screens
    ? spawn(process.execPath, [join(root, 'scripts/design/screens.cjs'), ready.url, evidence, join(work, 'profile')], { stdio: 'inherit' })
    : spawn(electron, [join(root, 'scripts/design/review-window.cjs'), ready.url, evidence, join(work, 'profile')], { stdio: 'inherit' })
  const [code, signal] = await once(browser, 'exit')
  if (code !== 0) throw new Error('Review window failed: ' + (signal ?? code))
  console.log('Design review evidence:', evidence)
}

try {
  await runReview()
} finally {
  if (service && service.exitCode === null && !service.signalCode) { const closed = once(service, 'exit'); service.kill(); await closed }
  await rm(work, { recursive: true, force: true })
}
