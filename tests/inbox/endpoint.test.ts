import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHost } from '../../server/host.ts'
import { SCHEMA_VERSION } from '../../src/domain/types.ts'
import { createHttpStore } from '../../src/data/httpStore.ts'
import { createMemoryStore } from '../../src/data/memoryStore.ts'
import { blobSink, exportArchive, importArchive } from '../../src/data/archive.ts'
import { INBOX_KEY, type InboxView } from '../../src/capture/inbox.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})
async function start(accounts = false) {
  const dataDir = mkdtempSync(join(tmpdir(), 'wv-inbox-route-'))
  const host = createHost({ dataDir, accounts })
  const server = createServer((req, res) => host.handler(req, res))
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  cleanup.push(() => {
    server.closeAllConnections()
    server.close()
    host.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api'
  const store = createHttpStore({ base })
  if (!accounts)
    await store.putSettings({
      T0: Date.UTC(2000, 0, 1),
      yPerYear: 12,
      stepsPerYear: 600,
      physicsSeed: 123,
      qualityTier: 'auto',
      firstRunComplete: true,
      lastBackupAt: null,
      autoBackupEnabled: false,
      createdAt: Date.now(),
      schemaVersion: SCHEMA_VERSION,
    })
  return { store, url: base + '/capture/inbox' }
}
const headers = { 'x-wv-client': 'test', 'content-type': 'application/json' }
it('requires a local workspace, same origin and client header', async () => {
  const { url } = await start()
  expect((await fetch(url)).status).toBe(403)
  expect((await fetch(url, { headers: { ...headers, origin: 'https://elsewhere.example' } })).status).toBe(403)
  expect((await fetch((await start(true)).url, { headers })).status).toBe(403)
})

it('backs up draft media and restores receipt and bytes', async () => {
  const { url, store } = await start()
  const upload = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    text: 'Draft',
    context: 'Sample',
    files: [{ name: 'scan.pdf', mime: 'application/pdf', data: Buffer.from('unreadable').toString('base64') }],
  }
  const result = await fetch(url, { headers, method: 'POST', body: JSON.stringify({ action: 'create', upload }) })
  expect(result.status).toBe(200)
  const view = (await result.json()) as InboxView
  expect(view.entries[0].id).toBe(upload.id)
  expect(await (await fetch(url + '/count', { headers })).json()).toEqual({ pending: 1 })
  expect((await fetch(url + '/count')).status).toBe(403)
  expect((await fetch(url + '/count', { headers, method: 'POST' })).status).toBe(405)
  const sink = blobSink()
  await exportArchive(store, sink, { origin: 'http://localhost:5173' })
  const restored = createMemoryStore()
  await importArchive(restored, sink.blob(), { allowWithoutBackup: true })
  const state = await restored.getKv<InboxView>(INBOX_KEY)
  expect(state?.entries[0].text).toBe(upload.text)
  expect(await (await restored.getBlob(view.entries[0].files[0].blobId))?.text()).toBe('unreadable')
})
