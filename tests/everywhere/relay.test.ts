import { resolveFiles, remoteTools } from '../../server/everywhere/attachments.ts'
import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { randomBytes } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CaptureInbox } from '../../server/captureInbox.ts'
import { SCHEMA_VERSION } from '../../src/domain/types.ts'
import { openWorldDb } from '../../server/worldDb.ts'
import { Relay, secret, type Parcel } from '../../server/everywhere/relay.ts'
import { relayServer } from '../../server/everywhere/http.ts'
import { hash, scopes, type Principal } from '../../server/everywhere/model.ts'
import { processRows } from '../../server/everywhere/drive.ts'
import { Vault } from '../../server/everywhere/vault.ts'
import { macBridge, synchronize } from '../../server/everywhere/sync.ts'
import { createMemoryClient } from '../../server/memoryAccess.ts'
import { localCapture } from '../../server/everywhere/local.ts'
import { decodeTodos, TODO_KEY } from '../../src/data/todos.ts'
import type { KnowledgeSnapshot } from '../../src/knowledge/types.ts'
const clean: (() => void)[] = []
afterEach(() => {
  for (const fn of clean.splice(0).reverse()) fn()
})
const owner: Principal = { name: 'Owner', id: 'owner', owner: true, scopes: [] }
const agent: Principal = { name: 'Test', id: 'test', scopes: [...scopes] }
const input = { requestId: 'abc-1234', text: 'Met with Amara Bell about greenhouse design. Follow up next week.' }
const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'wv-relay-test-'))
  const key = randomBytes(32).toString('base64')
  const vault = new Vault(join(dir, 'relay.sqlite'), key)
  const relay = new Relay(vault, 'https://worldview.example')
  const db = openWorldDb(join(dir, 'world.sqlite'))
  db.putSettings({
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
  const inbox = new CaptureInbox(db, dir)
  clean.push(() => {
    inbox.close()
    db.close()
    vault.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const send = vi.fn(async (op: string, a: unknown = {}) => relay.sync(op, a as Record<string, unknown>))
  const sync = () =>
    synchronize(
      inbox,
      dir,
      new Set(['memory', 'people', 'media', 'books', 'writing']),
      send as Parameters<typeof synchronize>[3],
    )
  const review = (id: string) => relay.owner('review', { id }, owner) as Parcel
  const create = (data: Record<string, unknown> = input) => relay.call(agent, 'capture', data) as { id: string }
  const decide = (d: Parcel, action = 'approve') =>
    relay.owner('decision', { id: d.item.id, revision: d.item.revision, fields: d.item.fields, action }, owner)
  return { db, dir, relay, key, vault, sync, send, inbox, review, create, decide }
}

it('waits for owner approval, accepts explicit tasks, files once after a lost ack, returns scoped citations and prunes excluded originals', async () => {
  const { db, create, sync, send, relay, review, decide } = fixture()
  const bytes = Buffer.from('sample audio')
  const data = { ...input, files: [{ name: 'recording.m4a', mime: 'audio/mp4', data: bytes.toString('base64') }] }
  const { id } = create(data)
  expect(create(data).id).toBe(id)
  expect(() => create({ ...data, text: 'Something else' })).toThrow(/already used/)
  expect(() => relay.owner('decision', { id }, agent)).toThrow()
  expect(() => relay.call({ ...agent, id: 'another' }, 'get_capture_status', { id })).toThrow()
  expect(relay.call(agent, 'get_recent_activity', {})).toMatchObject({ results: [] })
  const draft = review(id)
  expect(draft.item.fields.selected).toEqual([])
  draft.item.fields.selected = draft.item.suggestions.map((s) => s.id)
  draft.item.fields.title = 'Glasshouse planning'
  decide(draft)
  expect(() => decide(draft)).toThrow(/changed/)
  expect(db.listNodes()).toHaveLength(0)
  send
    .mockImplementationOnce(async () => relay.sync('queue', {}))
    .mockImplementationOnce(async () => review(id))
    .mockImplementationOnce(async () => ({ data: data.files[0].data }))
    .mockRejectedValueOnce(Error('Lost acknowledgement'))
  expect((await sync()).blocked).toBe(1)
  await sync()
  expect(review(id).phase).toBe('filed')
  expect(db.listNodes()).toHaveLength(1)
  expect(db.crm.rows('people')).toHaveLength(1)
  expect(decodeTodos(db.getKv(TODO_KEY)).tasks).toHaveLength(1)
  const source = db.getKv<KnowledgeSnapshot>('knowledge.v1')!
  const record = source.sources[0]
  expect(relay.call(agent, 'search_memory', { query: 'greenhouse' })).toMatchObject({
    results: [{ id: record.id, citation: { id: source.passages[0].id } }],
  })
  expect(relay.call(agent, 'read_passage', { id: source.passages[0].id })).toMatchObject({ text: input.text })
  expect(relay.call(agent, 'read_attachment', { id: record.id, hash: hash(bytes) })).toMatchObject({
    data: data.files[0].data,
  })
  expect(() =>
    relay.call({ ...agent, scopes: ['media'] }, 'read_attachment', { id: record.id, hash: hash(bytes) }),
  ).toThrow()
  send.mockClear()
  await sync()
  expect(send.mock.calls.map((a) => a[0])).toEqual(['queue', 'manifest', 'finish'])
  record.excluded = true
  source.revision++
  db.putKv('knowledge.v1', source)
  await sync()
  expect(() => relay.call(agent, 'read_record', { id: record.id })).toThrow()
  expect(relay.store.has('media', hash(bytes))).toBe(false)
})

it('carries edits both ways, rejects stale decisions and retains both versions of concurrent edits', async () => {
  const { inbox, db, create, sync, relay, review, decide } = fixture()
  const { id } = create()
  await sync()
  const first = review(id)
  expect(first.item.revision).toBe(1)
  expect(first.phase).toBe('review')
  expect(db.getKnowledgeRevision()).toBe(0)
  relay.call(agent, 'answer_clarification', { id, revision: first.item.revision, text: 'Amara at the greenhouse' })
  expect(() => decide(first)).toThrow(/changed/)
  const local = inbox.snapshot().entries[0]
  inbox.decide({ ...local, fields: { ...local.fields, body: 'Mac edits' }, action: 'save' })
  const remote = review(id)
  remote.item.fields.body = 'Phone edits'
  decide(remote)
  await sync()
  const conflicted = review(id)
  expect(conflicted.phase).toBe('conflict')
  expect(conflicted.item.prior?.at(-1)?.body).toBe('Mac edits')
  expect(inbox.snapshot().entries[0].fields.body).toBe('Mac edits')
  expect(db.listNodes()).toHaveLength(0)
  decide(conflicted)
  await sync()
  expect(review(id).phase).toBe('filed')
  expect(inbox.snapshot().entries[0].fields.body).toBe('Phone edits')
  expect(inbox.snapshot().entries[0].text).toBe(input.text)
})

it('protects a file-only original through an interrupted upload, extraction failure, backup and restore', async () => {
  const { inbox, dir, key, vault, create, sync, relay, review } = fixture()
  const file = { name: 'page.pdf', mime: 'application/pdf', data: Buffer.from('unreadable document').toString('base64') }
  expect(() => create({ ...input, files: [{ ...file, data: 'invalid' }] })).toThrow()
  const { id } = create({ requestId: 'only-file', files: [file] })
  expect(review(id).phase).toBe('waiting')
  await sync()
  await vi.waitFor(() => expect(inbox.snapshot().entries[0].status).toBe('failed'), { timeout: 10000 })
  await sync()
  expect(review(id).phase).toBe('review')
  expect(inbox.original(inbox.snapshot().entries[0]).files[0].data).toBe(file.data)
  expect(relay.owner('original', { id, hash: review(id).item.files[0].hash }, owner)).toEqual({ data: file.data })
  const path = join(dir, 'backup.sqlite')
  await vault.backup(path)
  expect(readFileSync(path).includes('unreadable document')).toBe(false)
  expect(() => new Vault(path, randomBytes(32).toString('base64'))).toThrow(/encrypted/)
  const restored = new Vault(path, key)
  expect(restored.get('draft', id)).toMatchObject({ item: { id } })
  restored.close()
}, 16000)

it('isolates Google Drive retries, limits results, expires both cells and forbids approval', () => {
  const { relay } = fixture()
  const { token } = relay.owner('issue', { name: 'Drive', scopes: ['capture'] }, owner) as { token: string }
  const row = ['agent-0001', JSON.stringify({ op: 'capture', args: { text: input.text, missingOriginal: true } })]
  const [write] = processRows(relay, token, [row], 10)
  const [reply, expires] = write.values[0]
  expect(JSON.parse(reply)).toMatchObject({ missingOriginal: true, phase: 'review' })
  expect(processRows(relay, token, [[...row, reply, expires]], 20)).toHaveLength(0)
  expect(processRows(relay, token, [row], 25)[0].values).toEqual(write.values)
  expect(processRows(relay, token, [['agent-0002', '{"op":"decision","args":{}}']], 30)[0].values[0][0]).toContain('error')
  expect(processRows(relay, token, [[...row, reply, expires]], 86400020)[0].values).toEqual([['', '', '', '']])
  expect(relay.call(owner, 'get_inbox', {})).toHaveLength(1)
})

it('accepts only a matching workspace and an explicitly granted local capture scope', () => {
  const { inbox, db, dir } = fixture()
  expect(
    macBridge(inbox, dir, {
      WORLDVIEW_RELAY_URL: 'https://example.org',
      WORLDVIEW_SYNC_TOKEN: secret(),
      WORLDVIEW_SYNC_WORKSPACE: dir + '/other',
    }),
  ).toBeUndefined()
  const cli = createMemoryClient(db, 'local', { name: 'Local', allowInbox: true, sourceIds: [] }).client
  const client = { ...cli, tokenHash: '' }
  expect(() => localCapture(inbox, { ...client, allowInbox: false }, 'capture', input)).toThrow()
  expect(localCapture(inbox, client, 'capture', input)).toEqual(localCapture(inbox, client, 'capture', input))
  expect(inbox.snapshot().entries).toHaveLength(1)
  expect(db.listNodes()).toHaveLength(0)
})

it('exposes scoped MCP and HTTP with real revocation and owner separation', async () => {
  const { relay } = fixture(),
    admin = secret(),
    mac = secret()
  const server = relayServer(relay, admin, mac)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  clean.push(() => {
    server.closeAllConnections()
    server.close()
  })
  const port = (server.address() as AddressInfo).port
  const base = 'http://127.0.0.1:' + port
  const post = (path: string, token: string, a: object = {}, origin?: string) =>
    fetch(base + path, {
      method: 'POST',
      headers: { host: 'worldview.example', authorization: 'Bearer ' + token, ...(origin ? { origin } : {}) },
      body: JSON.stringify(a),
    })
  const agentData = relay.owner('issue', { name: 'Chat', scopes: ['capture'] }, owner) as { token: string; id: string }
  const headers = { authorization: 'Bearer ' + agentData.token }
  const client = new Client({ name: 'worldview-integration-test', version: '1.0' })
  const { request } = await import('node:http')
  const proxy = (await import('node:http')).createServer((req, res) => {
    const upstream = request(
      base + req.url,
      { method: req.method, headers: { ...req.headers, host: 'worldview.example' } },
      (out) => {
        res.writeHead(out.statusCode!, out.headers)
        out.pipe(res)
      },
    )
    req.pipe(upstream)
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  clean.push(() => {
    proxy.closeAllConnections()
    proxy.close()
  })
  const url = 'http://127.0.0.1:' + (proxy.address() as AddressInfo).port
  const auth = (path: string, token: string, a: object = {}, origin?: string) =>
    fetch(url + path, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, ...(origin ? { origin } : {}) },
      body: JSON.stringify(a),
    })
  expect((await post('/owner/status', admin)).status).toBe(403)
  expect((await auth('/owner/status', admin, {}, 'https://invalid.example')).status).toBe(403)
  expect((await auth('/owner/status', admin)).status).toBe(200)
  expect((await auth('/sync/queue', admin)).status).toBe(401)
  expect((await auth('/owner/decision', agentData.token)).status).toBe(403)
  expect((await auth('/owner/status', mac)).status).toBe(401)
  await client.connect(new StreamableHTTPClientTransport(new URL(url + '/api/mcp'), { requestInit: { headers } }))
  try {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toContain('capture')
    expect(tools.map((t) => t.name)).not.toContain('search_memory')
    const saved = await client.callTool({ name: 'capture', arguments: input })
    expect(saved.structuredContent).toMatchObject({ phase: 'review' })
    expect((await auth('/owner/revoke', admin, { id: agentData.id })).status).toBe(200)
    expect((await auth('/api/memory/capture', agentData.token, input)).status).toBe(401)
    await expect(client.listTools()).rejects.toThrow()
  } finally {
    await client.close()
  }
})

it('accepts host-provided originals with short-lived file references and rejects untrusted hosts before a download', async () => {
  const { relay, review } = fixture()
  const get = vi.fn(async () => new Response('photo', { headers: { 'content-type': 'image/jpeg' } }))
  const original = {
    file_id: 'file-a',
    file_name: 'page.jpg',
    download_url: 'https://files.oaiusercontent.com/file-a?sig=secret',
  }
  expect(remoteTools(agent).find((t) => t.name === 'capture_attachment')).toMatchObject({
    _meta: { 'openai/fileParams': ['attachments'] },
  })
  await expect(resolveFiles({ attachments: [{ ...original, download_url: 'http://127.0.0.1/' }] }, get)).rejects.toThrow()
  expect(get).not.toHaveBeenCalled()
  const input = await resolveFiles({ requestId: 'photo', attachments: [original] }, get)
  const receipt = relay.call(agent, 'capture_attachment', input) as { id: string }
  expect(review(receipt.id).item.files[0]).toMatchObject({ mime: 'image/jpeg', hash: hash('photo') })
  expect(JSON.stringify(review(receipt.id))).not.toContain('sig=secret')
  expect(get).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: 'error', credentials: 'omit' }))
})

it('explains competing identity matches, keeps suggestions separate and learns only explicitly accepted corrections', async () => {
  const { db, create, relay, sync, review, decide } = fixture()
  for (const name of ['Michael Bell', 'Michael Wu'])
    db.crm.command({
      operation: 'create',
      collection: 'people',
      requestId: crypto.randomUUID(),
      record: { fullName: name, firstName: 'Michael', lastName: name.split(' ')[1] },
    })
  await sync()
  const people = relay.call(agent, 'resolve_identity', { query: 'Michael' })
  expect(people).toMatchObject({ needsClarification: true })
  const { id } = create({ requestId: 'ambiguous', text: 'Met with Micheal about greenhouse design next week' })
  const d = review(id)
  const matches = d.item.suggestions.filter((s) => s.kind === 'person')
  expect(matches).toHaveLength(2)
  expect(matches.every((m) => m.reason.includes('Possible spelling'))).toBe(true)
  expect(d.item.fields.selected).toEqual([])
  relay.call(agent, 'answer_clarification', { id, revision: d.item.revision, text: 'Michael Wu' })
  const amended = review(id)
  expect(amended.item.clarifications).toEqual(['Michael Wu'])
  expect(amended.item.fields.body).toBe(d.item.text)
  const chosen = matches.find((s) => s.name === 'Michael Wu')!
  amended.item.fields.selected = [chosen.id]
  amended.item.fields.remember = [chosen.id]
  decide(amended)
  await sync()
  const next = review(create({ requestId: 'again', text: 'Met with Micheal about the greenhouse.' }).id)
  expect(next.item.suggestions.some((s) => s.name === 'Michael Wu' && s.reason.includes('Previously confirmed'))).toBe(true)
  expect(next.item.fields.selected).not.toContain(chosen.id)
  expect(relay.call(agent, 'get_person_context', { id: chosen.target })).toMatchObject({
    results: expect.arrayContaining([expect.objectContaining({ id: review(id).item.sourceId })]),
  })
})

it('resumes a partial manifest, verifies checksums and rejects stale upload generations', () => {
  const { relay } = fixture()
  const file = Buffer.from('file')
  const input = { records: [], assets: [hash(file)] }
  const first = relay.sync('manifest', input) as { batch: string }
  expect(() => relay.sync('finish', first)).toThrow(/Incomplete/)
  expect(() =>
    relay.sync('asset', { ...first, hash: hash(file), data: Buffer.from('different').toString('base64') }),
  ).toThrow()
  expect(relay.sync('manifest', input)).toMatchObject(input)
  relay.sync('asset', { batch: first.batch, hash: hash(file), data: file.toString('base64') })
  expect(relay.sync('manifest', input)).toMatchObject({ assets: [] })
  relay.sync('finish', first)
  relay.sync('manifest', { records: [], assets: [] })
  expect(() => relay.sync('asset', { ...first, hash: hash(file), data: file.toString('base64') })).toThrow(/superseded/)
})
