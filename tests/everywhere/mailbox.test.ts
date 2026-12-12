import { expect, it, afterEach, vi } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { CaptureInbox } from '../../server/captureInbox.ts'
import { openWorldDb } from '../../server/worldDb.ts'
import { SCHEMA_VERSION } from '../../src/domain/types.ts'
import { mailboxTemplate, privateInbox } from '../../server/connections/driveInbox.ts'
import { answer, respond, macMailbox } from '../../server/everywhere/mailbox.ts'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const metadata = {
  name: 'Worldview ChatGPT Inbox.txt',
  id: 'private-file-id',
  mimeType: 'text/plain',
  shared: false,
  ownedByMe: true,
  trashed: false,
  owners: [{ emailAddress: 'world@example.org' }],
  sha256Checksum: hash(mailboxTemplate),
}
const account = hash('world@example.org')
const req = { requestId: randomUUID(), op: 'capture', args: { text: 'Worldview connection test — safe to discard.' } }
const thread = {
  id: 'doco.abc-123',
  createdTime: new Date().toISOString(),
  author: { me: true },
  content: 'Worldview Private Inbox\n' + JSON.stringify(req),
}
const clean: (() => void)[] = []
afterEach(() => {
  for (const fn of clean.splice(0).reverse()) fn()
})
function setup() {
  const workspace = mkdtempSync(join(tmpdir(), 'wv-test-inbox-'))
  const db = openWorldDb(join(workspace, 'world.sqlite'))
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
  const inbox = new CaptureInbox(db, workspace)
  clean.push(() => {
    inbox.close()
    db.close()
    rmSync(workspace, { recursive: true, force: true })
  })
  const config = { version: 1 as const, workspace, id: metadata.id, account, read: [] }
  return { db, config, inbox }
}

it('keeps a queued request unfiled and idempotent on restart, rejects edits and unsafe operations', () => {
  const { db, config, inbox } = setup()
  const response = respond(inbox, config, thread)!
  const { result } = JSON.parse(response.split('\n')[1])
  expect(result.phase).toBe('review')
  expect(respond(inbox, config, thread)).toBe(response)
  expect(inbox.snapshot().entries).toHaveLength(1)
  expect(db.getKv('knowledge.v1')).toBeUndefined()
  expect(() => answer(inbox, config, { ...req, args: { text: 'a different note' } })).toThrow()
  for (const op of ['approve', 'file', 'read_attachment', 'search_memory', 'search_people', 'propose_update'])
    expect(() => answer(inbox, config, { ...req, op, args: { query: 'something' } })).toThrow()
  expect(respond(inbox, config, { ...thread, author: { me: false } })).toBeUndefined()
  expect(respond(inbox, config, { ...thread, replies: [{ ...thread, content: response }] })).toBeUndefined()
  expect(() =>
    answer(inbox, { ...config, id: 'other-inbox' }, { ...req, op: 'get_capture_status', args: { id: result.id } }),
  ).toThrow()
  const args = { id: result.id, revision: result.revision, text: 'This was a test.' }
  const clarify = { ...req, requestId: randomUUID(), op: 'answer_clarification', args }
  answer(inbox, config, clarify)
  answer(inbox, config, clarify)
  expect(() => answer(inbox, config, { ...clarify, args: { ...args, text: 'Stale' } })).toThrow()
  expect(inbox.snapshot().entries[0]).toMatchObject({ status: 'review', raw: req.args.text, clarifications: [args.text] })
  expect(db.getKv('knowledge.v1')).toBeUndefined()
})

it.each([
  { shared: true },
  { shared: undefined },
  { ownedByMe: false },
  { trashed: true },
  { sha256Checksum: 'bad' },
  { owners: [{ emailAddress: 'other@example.org' }] },
])('stops before accessing threads on file change %o', async (override) => {
  const fetcher = vi.fn(async () => Response.json({ ...metadata, ...override }))
  const api = privateInbox(fetcher, () => {}, account)
  await expect(api.threads(metadata.id)).rejects.toThrow()
  await expect(api.respond(metadata.id, thread.id, 'irrelevant')).rejects.toThrow()
  expect(fetcher.mock.calls).toHaveLength(2)
})
it('handles offline polling, interrupted receipt, revocation, pagination and retry without duplication', async () => {
  const { inbox, config, db } = setup()
  const folder = join(config.workspace, 'connections')
  mkdirSync(folder)
  writeFileSync(join(folder, 'worldview-inbox.private.json'), JSON.stringify(config))
  let fail = true
  const posts: string[] = []
  const api = privateInbox(
    async (url, init) => {
      if (init?.method === 'POST') {
        expect(url).toContain('/comments/doco.abc-123/replies?')
        if (fail) throw Error('offline')
        posts.push(JSON.parse(String(init.body)).content)
        return Response.json({ id: 'ok' })
      }
      if (!url.includes('comments?')) return Response.json(metadata)
      return Response.json(url.includes('pageToken=next') ? { comments: [thread] } : { nextPageToken: 'next' })
    },
    () => {},
    account,
  )
  const drive = { privateInbox: () => api, status: async () => ({ connected: true }) } as unknown as Parameters<
    typeof macMailbox
  >[1]
  const worker = macMailbox(inbox, drive, config.workspace)!
  clean.push(() => worker.close())
  await vi.waitFor(() => expect(worker.status().busy).toBe(false))
  expect(worker.status().error).not.toBe('')
  expect(inbox.snapshot().entries).toHaveLength(1)
  fail = false
  await worker.tick(true)
  expect(posts).toHaveLength(1)
  expect(posts[0]).toContain('"phase":"review"')
  expect(inbox.snapshot().entries).toHaveLength(1)
  db.putKv('importInProgress', true)
  await worker.tick(true)
  expect(posts).toHaveLength(1)
  worker.close()
  await worker.tick(true)
  expect(posts).toHaveLength(1)
})
