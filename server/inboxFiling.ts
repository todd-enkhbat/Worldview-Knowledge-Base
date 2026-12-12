import { randomUUID, createHash } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeNodeDraft, slugify, validateNode } from '../src/domain/validate.ts'
import { placeAnchor, toPlacedAnchors } from '../src/domain/placement.ts'
import { decodeReading } from '../src/reading/model.ts'
import { decodeTodos, TODO_KEY } from '../src/data/todos.ts'
import { splitPassages } from '../src/knowledge/parsers.ts'
import type { KnowledgeSource, SourceVersion } from '../src/knowledge/types.ts'
import type { CrmEntityRef } from '../src/crm/types.ts'
import type { CollectionsSnapshot } from '../src/workspace/collections.ts'
import { INBOX_KEY, type Inbox, type Capture } from '../src/capture/inbox.ts'
import type { WorldDb } from './worldDb.ts'
import { normalizeName, permittedSource } from './inboxContext.ts'
import type { ChangeBus } from './changes.ts'

export const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
export function retain(dir: string, id: string, data: Buffer) {
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, randomUUID() + '.part')
  writeFileSync(tmp, data, { mode: 0o600, flush: true })
  renameSync(tmp, join(dir, id))
}

export function fileCapture(db: WorldDb, dir: string, inbox: Inbox, item: Capture, bus?: ChangeBus) {
  const settings = db.getSettings()
  if (!settings?.firstRunComplete) throw new Error('Finish setting up this workspace before filing.')
  const { title, body, topics, summary, selected, remember } = item.fields
  if (!title || !body.trim()) throw new Error('Add a title and note before filing.')
  const chosen = item.suggestions.filter((x) => selected.includes(x.id))
  const now = Date.now(),
    id = randomUUID(),
    versionId = randomUUID()
  const text = (summary.trim() ? summary.trim() + '\n\n' : '') + body.trim()
  const tags = [...new Set(topics.filter(Boolean))]
  const nodes = db.listNodes()
  const node = makeNodeDraft(
    'idea',
    {
      title,
      contentMd: text,
      tags,
      libraryOrigin: 'saved',
      temporalOrigin: Math.max(settings.T0, Math.min(now, item.createdAt)),
      slug: slugify(
        title,
        nodes.map((n) => n.slug),
      ),
      provenance: { source: 'file', ref: 'capture.txt', keptAt: now },
    },
    { now },
  )
  const reading = decodeReading(db.getKv('reading.v1'))
  const collections = db.getKv<CollectionsSnapshot>('collections.v1')
  const refs: CrmEntityRef[] = []
  const todos = decodeTodos(db.getKv(TODO_KEY))
  const projectIds = chosen.filter((x) => x.kind === 'project').map((x) => x.target)
  const stale = new Error('A selected connection changed. Remove it and review the draft again.')
  for (const x of chosen) {
    if (x.kind === 'note') {
      const target = permittedSource(db, x.target)
      if (!target || target.title !== x.name) throw stale
      if (target.nodeId) node.links.push({ kind: 'relates', targetId: target.nodeId, createdAt: now })
      else
        reading.connections.push({
          id: randomUUID(),
          from: { kind: 'source', id },
          to: { kind: 'source', id: target.id },
          relation: 'related',
          createdAt: now,
        })
    } else if (x.kind === 'project') {
      const project = collections?.collections.find((p) => p.id === x.target && !p.deletedAt && p.title === x.name)
      if (!project) throw stale
      project.sourceIds.push(id)
      project.updatedAt = now
    } else if (x.kind === 'task') {
      todos.tasks.unshift({ listId: 'inbox', id: randomUUID(), text: x.name, done: false })
    } else if (x.kind === 'person' || x.kind === 'company') {
      if (x.kind === 'person') {
        const p = db.crm.get('people', x.target)
        if (!p || p.archivedAt || p.mergedIntoId || (p.fullName || (p.firstName + ' ' + p.lastName).trim()) !== x.name)
          throw stale
        if (remember.includes(x.id) && projectIds.length <= 1) {
          const project = projectIds[0] ?? ''
          inbox.preferences = inbox.preferences.filter((r) => r.mention !== x.mention || r.project !== project)
          inbox.preferences.push({ mention: x.mention, project, person: x.target, name: x.name })
        }
      } else {
        const c = db.crm.get('companies', x.target)
        if (!c || c.archivedAt || c.name !== x.name) throw stale
      }
      refs.push({ type: x.kind, id: x.target })
    }
  }
  node.anchorXZ = placeAnchor(
    node,
    toPlacedAnchors(
      nodes.filter((n) => n.deletedAt === null),
      settings,
    ),
    settings,
  )
  const valid = validateNode(node, { settings, others: nodes, now })
  if (!valid.ok) throw new Error(valid.errors[0].message)
  const raw = Buffer.from(item.raw || item.text || text)
  const blob = 'knowledge-' + digest(raw)
  retain(dir, blob, raw)
  const source: KnowledgeSource = {
    id,
    externalId: 'inbox:' + item.id,
    kind: 'thought',
    title,
    currentVersionId: versionId,
    nodeId: node.id,
    createdAt: item.createdAt,
    updatedAt: now,
    excluded: false,
    aiAllowed: true,
    tags,
    projectionDigest: digest(JSON.stringify({ title, text })),
  }
  const version: SourceVersion = {
    id: versionId,
    sourceId: id,
    text,
    createdAt: now,
    authoredAt: null,
    origin: 'capture',
    contentHash: digest(text),
    originalBlobId: blob,
    originalName: 'capture.txt',
    metadata: { captureId: item.id, capturedAt: item.createdAt },
  }
  const passages = splitPassages({
    externalId: source.externalId,
    title,
    kind: 'thought',
    text,
    authoredAt: null,
    messages: [{ text, role: 'unknown', start: 0, end: text.length, authoredAt: null }],
  }).map((p) => ({ ...p, id: randomUUID(), sourceId: id, versionId, nodeId: node.id, title }))
  const revision = db.getKnowledgeRevision()
  item.status = 'filed'
  item.sourceId = id
  const changed = [INBOX_KEY, 'knowledge.v1']
  const applied = db.commitKnowledge(
    { schemaVersion: 1, revision: revision + 1, upserts: { sources: [source], versions: [version], passages }, deletes: {} },
    {
      expectedRevision: revision,
      idempotencyKey: 'inbox:' + item.id,
      nodes: [node],
      expectedNodes: { [node.id]: null },
      assets: [{ id: blob, mime: 'text/plain', bytes: raw.length, kind: 'file', createdAt: now, nodeId: null }],
    },
    () => {
      if (db.getKv<Inbox>(INBOX_KEY)?.revision !== inbox.revision) throw stale
      for (const x of chosen.filter((x) => x.kind === 'contact')) {
        if (db.crm.rows('people', false).some((p) => normalizeName(p.fullName) === normalizeName(x.name))) throw stale
        const person = randomUUID()
        db.crm.commandInTransaction(
          {
            operation: 'create',
            collection: 'people',
            requestId: person,
            record: {
              id: person,
              fullName: x.name,
              firstName: x.name.split(' ')[0],
              lastName: x.name.split(' ').slice(1).join(' '),
            },
          },
          'inbox',
        )
        refs.push({ type: 'person', id: person })
      }
      if (refs.length) {
        db.crm.commandInTransaction(
          {
            operation: 'create',
            collection: 'notes',
            requestId: 'capture:' + id,
            record: { body: title, entityRefs: refs, captureSourceId: id },
          },
          'inbox',
        )
        changed.push('crm.v1')
      }
      if (chosen.some((x) => x.kind === 'task')) {
        todos.revision++
        db.putKv(TODO_KEY, decodeTodos(todos))
        changed.push(TODO_KEY)
      }
      if (collections && projectIds.length) {
        collections.revision++
        db.putKv('collections.v1', collections)
        changed.push('collections.v1')
      }
      if (chosen.some((x) => x.kind === 'note')) {
        reading.revision++
        db.putKv('reading.v1', decodeReading(reading))
        changed.push('reading.v1')
      }
      inbox.revision++
      db.putKv(INBOX_KEY, inbox)
    },
  )
  if (!applied) throw stale
  bus?.publish({ v: 1, from: 'inbox', change: { type: 'kv', keys: changed } })
  bus?.publish({ v: 1, from: 'inbox', change: { type: 'nodes', ids: [node.id] } })
}
