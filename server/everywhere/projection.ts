import { readFileSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import type { WorldDb } from '../worldDb.ts'
import { maxCaptureBytes, type Inbox, INBOX_KEY } from '../../src/capture/inbox.ts'
import type { KnowledgeSnapshot } from '../../src/knowledge/types.ts'
import { isArtifactProjection } from '../../src/knowledge/derived.ts'
import { artifactContext } from '../../src/knowledge/artifacts/policy.ts'
import { ARTIFACTS_KV, type ArtifactSnapshot } from '../../src/knowledge/artifacts/types.ts'
import type { CollectionsSnapshot } from '../../src/workspace/collections.ts'
import { decodeReading } from '../../src/reading/model.ts'
import { decodeBookshelf } from '../../src/bookshelf/model.ts'
import { decodeWriting, plainTextFromWriting, writingAssetIds } from '../../src/writing/model.ts'
import { hash, record, type Memory } from './model.ts'

export function projection(db: WorldDb, dir: string, include: Set<string>) {
  const rows: Memory[] = [],
    assets = new Map<string, string>()
  let skipped = 0
  const add = (
    kind: Memory['kind'],
    id: string,
    title: string,
    text: string,
    at: number,
    refs: string[] = [],
    tags: string[] = [],
    version = String(at),
  ) => {
    const r: Memory = { kind, id, title, text, at, refs, tags, version, files: [], citations: [] }
    rows.push(r)
    return r
  }
  function attach(r: Memory, id: string, name?: string) {
    if (!include.has('media')) return
    const meta = db.getAssetMeta(id)
    if (!meta || !/^[a-zA-Z0-9_-]+$/.test(id) || !meta.bytes || meta.bytes > maxCaptureBytes) {
      skipped++
      return
    }
    const path = join(dir, id)
    try {
      const stat = lstatSync(path)
      if (!stat.isFile() || stat.size !== meta.bytes) throw Error()
      const digest = /-([a-f0-9]{64})$/.exec(id)?.[1] ?? hash(readFileSync(path))
      assets.set(digest, path)
      if (!r.files.some((f) => f.hash === digest))
        r.files.push({ hash: digest, mime: meta.mime, name: name ?? id, bytes: meta.bytes })
    } catch {
      skipped++
    }
  }
  const inbox = db.getKv<Inbox>(INBOX_KEY)
  const notes = new Map<string, Memory>()
  if (include.has('memory')) {
    const snapshot = db.getKv<KnowledgeSnapshot>('knowledge.v1')
    const versions = new Map(snapshot?.versions.map((v) => [v.id, v]))
    const nodes = new Map(db.listNodes().map((n) => [n.id, n]))
    const nodeSources = new Map(snapshot?.sources.map((s) => [s.nodeId, s.id]))
    for (const s of snapshot?.sources ?? []) {
      const n = s.nodeId ? nodes.get(s.nodeId) : undefined,
        v = versions.get(s.currentVersionId)
      if (
        !v ||
        v.sourceId !== s.id ||
        s.deleted ||
        s.excluded ||
        !s.aiAllowed ||
        (s.nodeId && (!n || n.deletedAt !== null || n.corpusExcluded || isArtifactProjection(n)))
      )
        continue
      const r = add(
        'note',
        s.id,
        s.title,
        v.text,
        s.updatedAt,
        n?.links.map((l) => nodeSources.get(l.targetId) ?? '').filter(Boolean),
        s.tags,
        v.id,
      )
      notes.set(s.id, r)
      for (const f of n?.attachments ?? []) attach(r, f.blobId, f.name)
      // Never transfer a bundled import. It can contain other, excluded sources.
    }
    for (const c of inbox?.entries ?? []) {
      const note = c.sourceId && notes.get(c.sourceId)
      if (note && c.status === 'filed') for (const file of c.files) attach(note, file.blobId, file.name)
    }
    const evidence = new Map<string, string>()
    for (const c of snapshot?.passages ?? []) {
      const r = notes.get(c.sourceId)
      if (r && r.version === c.versionId && c.start >= 0 && r.text.slice(c.start, c.end) === c.text) {
        r.citations.push({ id: c.id, start: c.start, end: c.end, role: c.role })
        evidence.set(c.id, c.versionId)
      }
    }
    const reading = decodeReading(db.getKv('reading.v1'))
    for (const h of [...reading.highlights, ...(reading.pdfHighlights ?? [])]) {
      const r = notes.get(h.sourceId)
      if (r && r.version === h.versionId) add('highlight', h.id, r.title, [h.quote, h.note].join('\n'), h.updatedAt, [r.id])
    }
    for (const h of reading.notes) {
      const r = notes.get(h.sourceId)
      if (r) add('highlight', h.id, r.title, h.text, h.updatedAt, [r.id])
    }
    for (const edge of reading.connections)
      if (edge.from.kind === 'source' && edge.to.kind === 'source') notes.get(edge.from.id)?.refs.push(edge.to.id)
    for (const p of db.getKv<CollectionsSnapshot>('collections.v1')?.collections ?? [])
      if (!p.deletedAt && p.sourceIds.every((id) => notes.has(id)))
        add(
          'project',
          p.id,
          p.title,
          [p.query, ...p.questions].filter(Boolean).join('\n'),
          p.updatedAt,
          p.sourceIds.filter((id) => notes.has(id)),
        )
    const artifacts = db.getKv<ArtifactSnapshot>(ARTIFACTS_KV)
    if (artifacts && snapshot)
      for (const page of artifactContext(artifacts, snapshot, { aiOnly: true })) {
        const sourceIds = artifacts.pages.find((p) => p.id === page.id)!.sourceIds
        if (
          sourceIds.every((id) => notes.has(id)) &&
          page.evidence.every((e) => evidence.get(e.passageId) === e.sourceVersionId)
        )
          add('context', page.id, page.title, page.content, page.updatedAt, sourceIds, [page.kind], page.revisionId)
      }
    if (include.has('writing'))
      for (const d of decodeWriting(db.getKv('writing.v1')).docs) {
        const refs = [d.sourceId, d.basedOnSourceId].filter((id): id is string => !!id)
        if (d.archivedAt || !refs.every((id) => notes.has(id))) continue
        const r = add('context', d.id, d.title, plainTextFromWriting(d.content), d.updatedAt, refs, ['writing'])
        for (const id of writingAssetIds(d)) attach(r, id)
      }
    if (include.has('books'))
      for (const b of decodeBookshelf(db.getKv('bookshelves.v1')).books) {
        if (b.archivedAt || (b.sourceId && !notes.has(b.sourceId))) continue
        const r = add(
          'context',
          b.id,
          b.title,
          [b.authors.join(', '), b.notes].join('\n'),
          b.updatedAt,
          b.sourceId ? [b.sourceId] : [],
          ['bookshelf'],
        )
        for (const id of b.evidencePhotos ?? []) attach(r, id)
      }
  }
  if (include.has('people')) {
    const entities = new Set<string>()
    for (const p of db.crm.rows('people', false)) {
      if (p.mergedIntoId) continue
      const r = add(
        'person',
        p.id,
        p.fullName || [p.firstName, p.lastName].join(' ').trim(),
        [p.jobTitle, p.description, p.location, ...p.emails, ...p.urls].filter(Boolean).join('\n'),
        p.updatedAt,
        p.companyIds,
        p.tags,
      )
      r.aliases = Array.isArray(p.aliases) ? p.aliases.filter((a) => typeof a === 'string') : []
      r.jobTitle = p.jobTitle
      r.firstName = p.firstName
      entities.add(p.id)
    }
    for (const c of db.crm.rows('companies', false)) {
      add('company', c.id, c.name, [c.domain, c.industry, c.description].join('\n'), c.updatedAt, [], c.tags).domain =
        c.domain
      entities.add(c.id)
    }
    for (const n of db.crm.rows('notes', false)) {
      const refs = n.entityRefs.map((e) => e.id).filter((id) => entities.has(id))
      if (n.captureSourceId) {
        notes.get(String(n.captureSourceId))?.refs.push(...refs)
        continue
      }
      if (!refs.length) continue
      const r = add('interaction', n.id, 'People note', n.body, n.updatedAt, refs)
      for (const id of n.attachmentAssetIds) attach(r, id)
    }
    for (const i of db.crm.rows('interactions', false)) {
      if (i.status === 'cancelled') continue
      const r = add(
        'interaction',
        i.id,
        i.title,
        i.body,
        i.occurredAt ?? i.startAt ?? i.updatedAt,
        [...i.personIds, ...i.companyIds],
        [i.status, i.type],
      )
      for (const id of i.attachmentAssetIds) attach(r, id)
    }
    for (const e of db.crm.rows('relationships', false))
      if (e.confirmed && entities.has(e.from.id) && entities.has(e.to.id))
        add('relationship', e.id, e.relation, e.context, e.updatedAt, [e.from.id, e.to.id])
    for (const p of inbox?.preferences ?? [])
      if (entities.has(p.person)) add('preference', hash(JSON.stringify(p)), p.mention, p.name, 0, [p.person, p.project])
  }
  const ids = new Set(rows.map((r) => r.id))
  for (const r of rows) if (r.kind !== 'preference') r.refs = [...new Set(r.refs.filter((id) => ids.has(id)))]
  return { rows: rows.map((r) => record.parse(r)), assets, skipped }
}
