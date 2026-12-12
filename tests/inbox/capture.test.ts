import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { CaptureInbox } from '../../server/captureInbox.ts'
import { exchange } from '../../server/inboxExchange.ts'
import { openWorldDb } from '../../server/worldDb.ts'
import { SCHEMA_VERSION } from '../../src/domain/types.ts'
import { INBOX_KEY, selectSuggestion } from '../../src/capture/inbox.ts'
import { referencedWorldAssets, PORTABLE_WORLD_KEYS } from '../../src/data/worldSnapshot.ts'
import { decodeTodos, TODO_KEY } from '../../src/data/todos.ts'
import { digest } from '../../server/inboxFiling.ts'
import type { KnowledgeSnapshot } from '../../src/knowledge/types.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const close of cleanup.splice(0)) close()
})
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'wv-inbox-'))
  const db = openWorldDb(join(root, 'world.sqlite'))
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
  const inbox = new CaptureInbox(db, root)
  cleanup.push(() => {
    inbox.close()
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const add = (text: string) => {
    inbox.receive({ id: randomUUID(), text, files: [], context: '', createdAt: Date.now() })
    return inbox.snapshot().entries[0]
  }
  return { db, inbox, add, root }
}

it('keeps originals private until approval, rejects stale edits and creates only selected records', () => {
  const { db, inbox, add } = fixture()
  const note = add('Met with Amara Bell about fintech infrastructure. Follow up next week.')
  expect(note.suggestions.map((x) => x.name)).toContain('Amara Bell')
  expect(note.dates).toContain('next week')
  expect(note.fields.selected).toEqual([])
  expect(db.listNodes()).toHaveLength(0)
  expect(db.getKnowledgeRevision()).toBe(0)
  const fields = { ...note.fields, title: 'Fintech infrastructure', selected: note.suggestions.map((s) => s.id) }
  inbox.decide({ ...note, fields, action: 'save' })
  expect(() => inbox.decide({ ...note, fields, action: 'approve' })).toThrow(/changed/)
  const command = { ...inbox.snapshot().entries[0], action: 'approve' }
  inbox.decide(command)
  expect(() => inbox.decide(command)).toThrow()
  expect(db.listNodes()).toHaveLength(1)
  expect(db.searchKnowledge('fintech').hits.length).toBeGreaterThan(0)
  expect(decodeTodos(db.getKv(TODO_KEY)).tasks).toHaveLength(1)
  expect(db.crm.rows('people')[0].fullName).toBe('Amara Bell')
  expect(db.crm.rows('notes')[0].captureSourceId).toBe(inbox.snapshot().entries[0].sourceId)
  const more = add('Amara Bell discussed fintech infrastructure')
  const related = more.suggestions.find((x) => x.kind === 'note')!
  inbox.decide({ ...more, action: 'approve', fields: selectSuggestion(more.fields, more.suggestions, related, true) })
  expect(db.listNodes().some((n) => n.links.length === 1)).toBe(true)
  expect(db.getKv<KnowledgeSnapshot>('knowledge.v1')?.sources).toHaveLength(2)
})

it('clarifies duplicate names and misspellings, records contextual choices, then forgets them', async () => {
  const { db, inbox, add } = fixture()
  for (const name of ['Michael Bell', 'Michael Wu'])
    db.crm.command({
      operation: 'create',
      requestId: randomUUID(),
      collection: 'people',
      record: { fullName: name, firstName: 'Michael' },
    })
  db.putKv('collections.v1', {
    schemaVersion: 1,
    revision: 1,
    collections: [
      { title: 'Aurora', sourceIds: [], id: 'a' },
      { title: 'Other', sourceIds: [], id: 'b' },
    ],
  })
  const note = add('Michael talked about Aurora on 03/04.')
  const people = note.suggestions.filter((x) => x.kind === 'person')
  expect(people).toHaveLength(2)
  expect(note.fields.selected).toEqual(['project:a'])
  expect(note.dates).toContain('03/04')
  const fields = selectSuggestion(note.fields, note.suggestions, people[0], true)
  fields.remember = [people[0].id]
  inbox.decide({ ...note, action: 'approve', fields })
  expect(inbox.snapshot().preferences[0].project).toBe('a')
  expect(add('Michael at Aurora').fields.selected).toEqual(['project:a'])
  expect(add('Micheal at Aurora and Other').suggestions.filter((s) => s.kind === 'person')).toHaveLength(2)
  await inbox.command({ action: 'forget', revision: inbox.snapshot().revision, index: 0 })
  expect(inbox.snapshot().preferences).toHaveLength(0)
})

it('recovers an incomplete upload, deduplicates replays and rejects conflicting iPhone approvals', async () => {
  const { root, inbox, db } = fixture()
  db.putKv('inbox.pair.v1', 'abcdef123456')
  const folder = join(root, inbox.channel())
  mkdirSync(folder)
  const id = randomUUID(),
    file = join(folder, id + '.upload.json')
  writeFileSync(file, '{')
  await expect(exchange(inbox, root)).rejects.toThrow()
  writeFileSync(file, JSON.stringify({ id, text: 'Quiet morning', files: [], context: '', createdAt: Date.now() }))
  await exchange(inbox, root)
  const note = inbox.snapshot().entries[0]
  expect(note.mobile).toBe(true)
  inbox.decide({ ...note, action: 'save' })
  const request = randomUUID()
  writeFileSync(join(folder, request + '.decision.json'), JSON.stringify({ ...note, action: 'approve' }))
  await exchange(inbox, root)
  expect(readFileSync(join(folder, request + '.ack.json'), 'utf8')).toContain('changed')
  expect(db.listNodes()).toHaveLength(0)
  writeFileSync(
    join(folder, randomUUID() + '.decision.json'),
    JSON.stringify({ ...inbox.snapshot().entries[0], action: 'approve' }),
  )
  await exchange(inbox, root)
  await exchange(inbox, root)
  expect(inbox.snapshot().entries).toHaveLength(1)
  expect(db.listNodes()).toHaveLength(1)
})

it('retains failed media through retry and includes it in verified backup references', async () => {
  const { inbox, db } = fixture()
  const data = Buffer.from('broken')
  const upload = {
    id: randomUUID(),
    text: '',
    context: '',
    createdAt: Date.now(),
    files: [{ name: 'scan.pdf', data: data.toString('base64'), mime: 'application/pdf' }],
  }
  inbox.receive(upload)
  await vi.waitFor(() => expect(inbox.snapshot().entries[0].status).toBe('failed'))
  inbox.decide({ ...inbox.snapshot().entries[0], action: 'retry' })
  await vi.waitFor(() => expect(inbox.snapshot().entries[0].status).toBe('failed'))
  const snapshot = db.readWorldSnapshot(PORTABLE_WORLD_KEYS)
  expect(snapshot.kv[INBOX_KEY]).toBeDefined()
  expect(referencedWorldAssets(snapshot).has('capture-' + digest(data))).toBe(true)
  expect(inbox.receive(upload).status).toBe('failed')
})

it('rolls back contact creation, node, and source together and respects a zero AI budget', async () => {
  const { inbox, db, add } = fixture()
  const item = add('Met with Amara Bell')
  vi.spyOn(db.crm, 'commandInTransaction').mockImplementation(() => {
    throw new Error('Failure')
  })
  expect(() =>
    inbox.decide({ ...item, action: 'approve', fields: { ...item.fields, selected: ['contact:amara bell'] } }),
  ).toThrow('Failure')
  expect(db.getKnowledgeRevision()).toBe(0)
  expect(db.listNodes()).toHaveLength(0)
  vi.stubEnv('WORLDVIEW_CAPTURE_OPENAI_KEY', 'fixture')
  vi.stubEnv('WORLDVIEW_CAPTURE_BUDGET', '0')
  await expect(inbox.command({ ...item, action: 'enhance' })).rejects.toThrow(/budget/)
  expect(inbox.snapshot().entries[0].status).toBe('review')
})

it('shares a Mac draft only on request and refuses decisions after pairing changes', async () => {
  const { inbox, db, root, add } = fixture()
  const item = add('Local draft')
  const channel = '123456abcdef'
  db.putKv('inbox.pair.v1', channel)
  mkdirSync(join(root, channel))
  const file = join(root, channel, item.id + '.mac.json')
  await exchange(inbox, root)
  expect(() => readFileSync(file)).toThrow()
  await inbox.command({ action: 'share', id: item.id, revision: item.revision, channel })
  await exchange(inbox, root)
  expect(JSON.parse(readFileSync(file, 'utf8')).text).toBe(item.text)
  db.putKv('inbox.pair.v1', '222222222222')
  expect(() => inbox.decide({ ...item, action: 'approve' }, true)).toThrow()
  expect(db.listNodes()).toHaveLength(0)
})

it('drops late extraction when processing permission is withdrawn', async () => {
  const { inbox } = fixture()
  const upload = {
    id: randomUUID(),
    text: '',
    context: '',
    createdAt: Date.now(),
    files: [{ name: 'broken.pdf', data: 'YnJva2Vu', mime: 'application/pdf' }],
  }
  const pending = inbox.receive(upload)
  await inbox.command({ id: pending.id, revision: pending.revision, action: 'pause' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(inbox.snapshot().entries[0].error).toMatch(/paused/)
})

it('checks the latest AI permission when accepting a suggested link', () => {
  const { inbox, db, add } = fixture()
  inbox.decide({ ...add('Carbon markets today'), action: 'approve' })
  const next = add('New carbon markets report')
  const link = next.suggestions.find((x) => x.kind === 'note')!
  const snapshot = db.getKv<KnowledgeSnapshot>('knowledge.v1')!
  snapshot.sources[0].aiAllowed = false
  snapshot.revision++
  db.putKv('knowledge.v1', snapshot)
  expect(() =>
    inbox.decide({ ...next, action: 'approve', fields: selectSuggestion(next.fields, next.suggestions, link, true) }),
  ).toThrow(/changed/)
  expect(add('Carbon markets report').suggestions.some((x) => x.kind === 'note')).toBe(false)
})

it('learns a custom nickname only in the approved project and supports forgetting', async () => {
  const { db, inbox, add } = fixture()
  db.crm.command({
    operation: 'create',
    requestId: randomUUID(),
    collection: 'people',
    record: { fullName: 'Michael Bell', firstName: 'Michael' },
  })
  db.putKv('collections.v1', { schemaVersion: 1, revision: 1, collections: [{ title: 'Aurora', sourceIds: [], id: 'a' }] })
  const note = add('Met with Mikey about Aurora')
  await inbox.command({ action: 'match', id: note.id, revision: note.revision, mention: 'Mikey', query: 'Michael Bell' })
  const draft = inbox.snapshot().entries[0]
  const person = draft.suggestions.find((x) => x.kind === 'person')!
  const fields = selectSuggestion(draft.fields, draft.suggestions, person, true)
  inbox.decide({ ...draft, action: 'approve', fields: { ...fields, remember: [person.id] } })
  expect(add('Mikey on Aurora').fields.selected).toContain(person.id)
  expect(add('Mikey elsewhere').fields.selected).not.toContain(person.id)
  await inbox.command({ action: 'forget', revision: inbox.snapshot().revision, index: 0 })
  expect(add('Mikey on Aurora').fields.selected).not.toContain(person.id)
})

it('sends only the requested draft and live permitted titles, with a monthly reservation and no automatic filing', async () => {
  const { inbox, db, add } = fixture()
  inbox.decide({ ...add('Fintech infrastructure context'), action: 'approve' })
  const note = add('Fintech infrastructure draft')
  const corpus = db.getKv<KnowledgeSnapshot>('knowledge.v1')!
  corpus.sources[0].aiAllowed = false
  corpus.revision++
  db.putKv('knowledge.v1', corpus)
  vi.stubEnv('WORLDVIEW_CAPTURE_OPENAI_KEY', 'mock-key')
  vi.stubEnv('WORLDVIEW_CAPTURE_BUDGET', '5')
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
    expect(inbox.view().spent).toBe(0.1)
    expect(String(options?.body)).not.toContain('Fintech infrastructure context')
    const text = JSON.stringify({ title: 'Fintech', body: note.text, summary: 'Draft review', topics: ['infrastructure'] })
    return Response.json({
      object: 'response',
      output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
      usage: { input_tokens: 1000, output_tokens: 500 },
    })
  })
  await inbox.command({ action: 'enhance', id: note.id, revision: note.revision })
  expect(mock).toHaveBeenCalledOnce()
  expect(inbox.view().spent).toBeCloseTo(0.003, 6)
  expect(inbox.snapshot().entries[0]).toMatchObject({ raw: note.text, status: 'review', fields: { title: 'Fintech' } })
  expect(db.listNodes()).toHaveLength(1)
})
