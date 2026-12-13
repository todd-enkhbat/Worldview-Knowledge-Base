// Run against a production build without opening the user's workspace.
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { openWorldDb } from '../../server/worldDb.ts'
import { seedFixture } from './fixture.mjs'
import { seedGraph } from './graph-fixture.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
await stat(join(root, 'dist/index.html')).catch(() => { throw Error('Run npm run build before starting the preview.') })
const dir = await mkdtemp(join(tmpdir(), 'worldview-preview-'))
let service
try {
  const db = openWorldDb(join(dir, 'world.sqlite'))
  try {
    seedFixture(db)
    seedGraph(db)
  } finally { db.close() }
  service = spawn(process.execPath, ['scripts/desktop/server.mjs', '--workspace', dir, '--dist', 'dist', '--port', '0'], {
    cwd: root, stdio: ['ignore', 'pipe', 'inherit'], env: { PATH: process.env.PATH, AI_PROVIDER: 'none' },
  })
  const closed = once(service, 'exit')
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => service.kill())
  const output = createInterface({ input: service.stdout })
  const info = await Promise.race([
    once(output, 'line').then(([line]) => JSON.parse(line)),
    closed.then(() => { throw Error('Preview could not start.') }),
  ])
  output.close()
  if (!info.worldviewDesktopReady || new URL(info.url).hostname !== '127.0.0.1') throw Error('Invalid preview service')
  console.log('Disposable demo data. Press Ctrl+C to stop and discard changes.')
  for (const route of ['explore?node=writing%3Acustom-paper', 'today', 'people']) console.log(info.url + '/#/' + route)
  const [code] = await closed
  process.exitCode = code ?? 1
} finally {
  if (service?.pid && service.exitCode === null && !service.signalCode) {
    const closed = once(service, 'exit')
    service.kill()
    await closed
  }
  await rm(dir, { recursive: true, force: true })
}
