import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { captureSchema, decisionSchema, maxCaptureBytes, type Capture } from '../../src/capture/inbox.ts'
import {
  hash,
  can,
  captureTools,
  definitions,
  permitted,
  prepare,
  recall,
  record,
  scopes,
  submission,
  type Memory,
  type Principal,
} from './model.ts'
import { Vault } from './vault.ts'

type Args = Record<string, unknown>
export type Parcel = {
  item: Capture
  phase: 'waiting' | 'review' | 'approved' | 'filed' | 'conflict'
  macRevision?: number
  mirroredRevision?: number
  reason?: string
}
interface Client extends Principal {
  expires: number
  oauth?: string
  digest: string
}
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const idSchema = z.uuid()
export const secret = () => randomBytes(32).toString('base64url')
function decode(data: unknown, expected?: string) {
  const bytes = Buffer.from(z.string().parse(data), 'base64')
  if (
    !bytes.length ||
    bytes.length > maxCaptureBytes ||
    bytes.toString('base64') !== data ||
    (expected && hash(bytes) !== expected)
  )
    throw Error('Invalid or incomplete original.')
  return bytes
}
export function validateFields(item: Capture) {
  const chosen = item.suggestions.filter((s) => item.fields.selected.includes(s.id))
  const groups = chosen.map((s) => s.group).filter(Boolean)
  if (
    chosen.length !== item.fields.selected.length ||
    new Set(groups).size !== groups.length ||
    item.fields.remember.some((id) => !chosen.some((s) => s.id === id && s.kind === 'person'))
  )
    throw Error('Choose one match per question.')
}
export class Relay {
  store: Vault
  origin: string
  private cache?: Memory[]
  constructor(store: Vault, origin: string) {
    this.store = store
    this.origin = origin
  }
  private rows() {
    return (this.cache ??= this.store.recent<Memory>('record'))
  }
  private clients() {
    return this.store.recent<Client>('client')
  }
  agent(token: string, oauth?: string): Principal | undefined {
    const c = this.clients().find((c) => (oauth ? c.oauth === oauth : !c.oauth && c.digest === hash(token)))
    if (c && c.expires > Date.now()) return { id: c.id, name: c.name, scopes: c.scopes }
  }
  audit(p: Principal, op: string, ok: boolean) {
    this.store.put('audit', randomUUID(), { actor: p.name, id: p.id, op, at: Date.now(), ok })
    this.store.trim('audit', 500)
  }
  status() {
    return {
      syncedAt: this.store.get<number>('meta', 'syncedAt') ?? null,
      records: this.rows().length,
      bytes: this.store.size(),
      clients: this.clients().map((c) => ({ name: c.name, id: c.id, scopes: c.scopes, expires: c.expires, oauth: c.oauth })),
      audit: this.store.recent('audit', 30),
      drive: this.store.get('meta', 'drive'),
    }
  }
  private drafts() {
    return this.store.recent<Parcel>('draft')
  }
  private draft(id: unknown, p?: Principal) {
    const d = this.store.get<Parcel>('draft', idSchema.parse(id))
    if (!d || (p && !p.owner && d.item.submission?.agent !== p.id)) throw Error('Draft unavailable.')
    return d
  }
  private save(d: Parcel) {
    d.item = captureSchema.parse(d.item)
    this.store.put('draft', d.item.id, d)
  }
  private brief(d: Parcel, p: Principal) {
    const { item: i, phase } = d
    const choices =
      phase === 'review' && can(p, 'inbox') && can(p, 'people')
        ? i.suggestions
            .filter(
              (s) =>
                s.kind === 'person' &&
                s.group &&
                !i.fields.selected.includes(s.id) &&
                this.rows().some((r) => r.kind === 'person' && r.id === s.target && r.title === s.name),
            )
            .slice(0, 10)
            .map((s) => ({ question: s.group, name: s.name, recordId: s.target, reason: s.reason }))
        : undefined
    return {
      id: i.id,
      revision: i.revision,
      phase,
      createdAt: i.createdAt,
      missingOriginal: i.submission?.missingOriginal,
      title: can(p, 'inbox') ? i.fields.title || i.files[0]?.name : undefined,
      review: this.origin + '/#review/' + i.id,
      sourceId: phase === 'filed' && can(p, 'memory') ? i.sourceId : undefined,
      questions: choices ? [...new Set(choices.map((c) => c.question))] : undefined,
      choices,
    }
  }
  private capture(tool: string, a: Args, p: Principal) {
    const { input, meta } = submission(tool, a, p)
    const key = JSON.stringify([p.id, meta.requestId])
    const previous = this.store.get<string>('request', key)
    if (previous) {
      const d = this.draft(previous, p)
      if (d.item.submission?.fingerprint !== meta.fingerprint) throw Error('Request ID already used for different content.')
      return this.brief(d, p)
    }
    if (meta.target && (!can(p, 'memory') || !this.rows().some((r) => r.kind === 'note' && r.id === meta.target)))
      throw Error('Target unavailable.')
    return this.store.transaction(() => {
      let total = 0
      const files = input.files.map((file) => {
        const bytes = decode(file.data, file.hash)
        total += bytes.length
        if (total > maxCaptureBytes) throw Error('Use 64 MiB or less per capture.')
        const digest = hash(bytes)
        this.store.put('original', digest, bytes)
        return { hash: digest, blobId: 'capture-' + digest, mime: file.mime, name: file.name, bytes: bytes.length }
      })
      const item: Capture = {
        ...input,
        files,
        submission: meta,
        mobile: false,
        status: 'processing',
        revision: 1,
        raw: input.text,
        dates: [],
        urls: [],
        suggestions: [],
        fields: { body: '', title: '', summary: '', topics: [], selected: [], remember: [] },
      }
      if (input.text.trim() && (!p.owner || !files.length)) prepare(item, this.rows())
      const d: Parcel = { item, phase: item.status === 'processing' ? 'waiting' : 'review' }
      this.save(d)
      this.store.put('request', key, item.id)
      return this.brief(d, p)
    })
  }
  call(p: Principal, op: string, a: Args): unknown {
    if (!definitions(p).some((t) => t.name === op)) throw Error('Operation unavailable.')
    if (captureTools.includes(op)) return this.capture(op, a, p)
    if (op === 'get_inbox')
      return this.drafts()
        .filter((d) => d.phase !== 'filed' && (p.owner || d.item.submission?.agent === p.id))
        .map((d) => this.brief(d, p))
    if (['get_capture_status', 'request_approval', 'answer_clarification'].includes(op)) {
      const d = this.draft(a.id, p)
      if (op === 'answer_clarification') {
        if (d.phase !== 'review' || d.item.revision !== a.revision) throw Error('Draft changed. Reload before saving.')
        const answer = z.string().trim().min(1).max(4000).parse(a.text)
        if (d.item.clarifications?.includes(answer)) return this.brief(d, p)
        d.item.clarifications = [...(d.item.clarifications ?? []), answer]
        // A clarification can add evidence, never tick a box or replace the person's edits.
        const proposed = structuredClone(d.item)
        proposed.context = [proposed.context, answer].join('\n')
        prepare(proposed, this.rows())
        for (const s of proposed.suggestions) {
          if (!d.item.suggestions.some((old) => old.id === s.id))
            d.item.suggestions.push({ ...s, reason: 'From clarification · ' + s.reason })
        }
        d.item.revision++
        this.save(d)
      }
      return this.brief(d, p)
    }
    const rows = permitted(this.rows(), p)
    if (op === 'read_attachment') {
      if (!rows.some((r) => r.id === a.id && r.files.some((f) => f.hash === a.hash))) throw Error('Attachment unavailable.')
      const bytes = this.store.bytes('media', sha.parse(a.hash))
      if (!bytes) throw Error('Attachment awaiting sync.')
      const offset = z
        .int()
        .min(0)
        .max(bytes.length)
        .parse(a.offset ?? 0)
      const part = bytes.subarray(offset, offset + 98304)
      return {
        hash: a.hash,
        offset,
        data: part.toString('base64'),
        nextOffset: offset + part.length < bytes.length ? offset + part.length : null,
      }
    }
    return { ...recall(op, a, rows), syncedAt: this.store.get('meta', 'syncedAt') ?? null }
  }
  owner(op: string, a: Args, p: Principal): unknown {
    if (!p.owner) throw Error('Owner sign-in required.')
    if (op === 'status') return this.status()
    if (op === 'issue') {
      const input = z
        .object({
          name: z.string().trim().min(1).max(80),
          scopes: z.array(z.enum(scopes)).min(1),
          days: z.int().min(1).max(365).default(30),
          oauth: z.string().trim().min(1).max(256).optional(),
        })
        .parse(a)
      if (input.oauth && this.clients().some((c) => c.oauth === input.oauth)) throw Error('OAuth client already registered.')
      const token = secret(),
        id = randomUUID()
      this.store.put('client', id, { ...input, id, digest: hash(token), expires: Date.now() + input.days * 86400000 })
      return { id, token: input.oauth ? undefined : token }
    }
    if (op === 'revoke') {
      this.store.remove('client', idSchema.parse(a.id))
      return { ok: true }
    }
    const d = this.draft(a.id)
    if (op === 'review') return d
    if (op === 'original') return this.original(d, a.hash)
    if (op !== 'decision') throw Error('Operation unavailable.')
    const cmd = decisionSchema.parse(a)
    if (cmd.revision !== d.item.revision || !['review', 'conflict'].includes(d.phase))
      throw Error('Draft changed. Reload before saving.')
    if (!cmd.fields || cmd.action === 'retry') throw Error('Missing edits.')
    if (cmd.action === 'approve' && (!cmd.fields.title || !cmd.fields.body.trim())) throw Error('Include a title and note.')
    d.item.prior = [...(d.item.prior ?? []), d.item.fields].slice(-10)
    d.item.fields = cmd.fields
    validateFields(d.item)
    d.item.revision++
    d.phase = cmd.action === 'approve' ? 'approved' : 'review'
    delete d.reason
    this.save(d)
    return this.brief(d, p)
  }
  private original(d: Parcel, key: unknown) {
    if (!d.item.files.some((f) => f.hash === key)) throw Error('Original unavailable.')
    const bytes = this.store.bytes('original', sha.parse(key))
    if (!bytes) throw Error('Original unavailable.')
    return { data: bytes.toString('base64') }
  }
  sync(op: string, a: Args): unknown {
    if (op === 'manifest') {
      const records = z.array(sha).parse(a.records),
        assets = z.array(sha).parse(a.assets)
      const batch = hash(JSON.stringify([records, assets]))
      const unchanged = this.store.get('meta', 'completedBatch') === batch && !this.store.has('meta', 'batch')
      this.store.transaction(() => {
        if (!unchanged) {
          this.store.prune('record', records)
          this.store.prune('media', assets)
        }
        this.store.put('meta', 'batch', batch)
        this.store.put('meta', 'expected', { records: records.length, assets: assets.length })
      })
      if (unchanged) return { batch, records: [], assets: [] }
      this.cache = undefined
      return {
        batch,
        records: records.filter((k) => !this.store.has('record', k)),
        assets: assets.filter((k) => !this.store.has('media', k)),
      }
    }
    if (['records', 'asset', 'finish'].includes(op)) {
      if (sha.parse(a.batch) !== this.store.get('meta', 'batch')) throw Error('Sync superseded.')
      if (op === 'records') {
        const values = z.array(record).parse(a.rows)
        this.cache = undefined
        this.store.transaction(() => {
          for (const r of values) this.store.put('record', hash(JSON.stringify(r)), r)
        })
      }
      if (op === 'asset') this.store.put('media', sha.parse(a.hash), decode(a.data, String(a.hash)))
      if (op === 'finish') {
        const expected = this.store.get<{ records: number; assets: number }>('meta', 'expected')
        if (!expected || expected.records !== this.store.count('record') || expected.assets !== this.store.count('media'))
          throw Error('Incomplete sync.')
        this.store.put('meta', 'completedBatch', a.batch)
        this.store.put('meta', 'syncedAt', Date.now())
        this.store.remove('meta', 'batch')
        return this.status()
      }
      return { ok: true }
    }
    if (op === 'queue')
      return this.drafts()
        .filter((d) => d.phase !== 'filed')
        .map((d) => ({
          id: d.item.id,
          phase: d.phase,
          revision: d.item.revision,
          macRevision: d.macRevision,
          mirroredRevision: d.mirroredRevision,
        }))
    const d = this.draft(a.id)
    if (op === 'pull') return d
    if (op === 'original') return this.original(d, a.hash)
    if (op !== 'ack' || d.phase === 'filed' || d.item.revision !== a.revision)
      throw Error('Draft changed. Reload before saving.')
    const local = captureSchema.parse(a.item)
    if (local.id !== d.item.id || local.submission?.fingerprint !== d.item.submission?.fingerprint)
      throw Error('Capture mismatch.')
    const before = JSON.stringify(d.item),
      previousPhase = d.phase
    d.macRevision = local.revision
    if (local.status === 'filed') {
      d.phase = 'filed'
      const prior = d.item.prior ?? []
      if (JSON.stringify(local.fields) !== JSON.stringify(d.item.fields)) prior.push(d.item.fields)
      d.item = { ...local, revision: d.item.revision, prior: prior.slice(-10) }
    } else if (a.conflict) {
      d.phase = 'conflict'
      d.reason = 'The Mac copy or a connection changed. Compare both versions and review again.'
      d.item.prior = [...(d.item.prior ?? []), local.fields].slice(-10)
    } else if (local.status !== 'processing') {
      if (local.status === 'failed') local.error = 'Extraction incomplete. Review originals or retry on your Mac.'
      d.phase = 'review'
      d.item = { ...local, revision: d.item.revision, prior: d.item.prior }
    }
    // Mirroring an unchanged draft should not invalidate a review open on the phone.
    if (previousPhase !== d.phase || JSON.stringify(d.item) !== before) d.item.revision++
    d.mirroredRevision = d.item.revision
    this.save(d)
    return this.brief(d, { id: 'sync', name: 'Mac', scopes: [] })
  }
}
