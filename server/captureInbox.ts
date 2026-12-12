import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import {
  type Capture,
  type Inbox,
  type InboxView,
  INBOX_KEY,
  decisionSchema,
  inboxSchema,
  maxCaptureBytes,
  uploadSchema,
} from '../src/capture/inbox.ts'
import { cloudStatus, enhance } from './inboxCloud.ts'
import { digest, fileCapture, retain } from './inboxFiling.ts'
import { interpret, normalizeName } from './inboxContext.ts'
import { extractPdfText } from './extractText.ts'
import { transcribeLocalMedia } from './localTranscription.ts'
import type { WorldDb } from './worldDb.ts'
import type { ChangeBus } from './changes.ts'
import { exchange } from './inboxExchange.ts'

const execute = promisify(execFile)
const pairing = 'inbox.pair.v1'
const conflict = 'The draft changed. Reload it before saving.'
export class CaptureInbox {
  readonly db: WorldDb
  private env: NodeJS.ProcessEnv
  private dir: string
  private bus?: ChangeBus
  private closed = false
  private controller?: AbortController
  private running = false
  private syncing = false
  private timer?: NodeJS.Timeout
  private syncError = ''
  constructor(db: WorldDb, dir: string, bus?: ChangeBus, env: NodeJS.ProcessEnv = process.env) {
    this.env = env
    this.db = db
    this.dir = dir
    this.bus = bus
  }
  start() {
    this.timer = setInterval(() => void this.tick(), 8000)
    this.timer.unref()
    void this.tick()
  }
  close() {
    this.closed = true
    this.controller?.abort()
    clearInterval(this.timer)
  }
  channel() {
    return this.db.getKv<string>(pairing) ?? ''
  }
  pairedHere(id: string) {
    return !!this.channel() && this.db.getKv('inbox.device.' + id) === digest(this.channel())
  }
  snapshot(): Inbox {
    return inboxSchema.parse(this.db.getKv(INBOX_KEY) ?? { schemaVersion: 1, revision: 0, entries: [], preferences: [] })
  }
  view(): InboxView {
    const data = this.snapshot()
    const shared = this.channel() ? data.entries.filter((x) => this.pairedHere(x.id)).map((x) => x.id) : []
    return { ...data, shared, channel: this.channel(), syncError: this.syncError, ...cloudStatus(this.db, this.env) }
  }
  private ready() {
    if (this.closed || !this.db.getSettings()?.firstRunComplete || this.db.getKv('importInProgress') !== undefined)
      throw new Error('Finish workspace setup or recovery before capturing.')
  }
  private save(state: Inbox) {
    this.ready()
    const expected = state.revision++
    if (!this.db.compareAndSwapKv(INBOX_KEY, inboxSchema.parse(state), expected)) throw new Error(conflict)
    this.notify()
  }
  private notify() {
    this.bus?.publish({ v: 1, from: 'inbox', change: { type: 'kv', keys: [INBOX_KEY] } })
  }
  async tick() {
    if (this.closed || this.syncing) return
    try {
      this.ready()
      this.syncing = true
      if (this.channel()) await exchange(this)
      this.syncError = ''
    } catch (err) {
      this.syncError = err instanceof Error ? err.message : 'Waiting for iCloud.'
    } finally {
      this.syncing = false
    }
    if (!this.closed) void this.drain()
  }
  receive(input: unknown, mobile = false, submission?: Capture['submission'], hold = false) {
    this.ready()
    const upload = uploadSchema.parse(input)
    const state = this.snapshot()
    const known = state.entries.find((x) => x.id === upload.id)
    if (known) return known
    if (mobile && this.db.getKv('inbox.device.' + upload.id)) throw new Error('This original was already received.')
    let total = 0
    const files = upload.files.map((f) => {
      const data = Buffer.from(f.data, 'base64')
      total += data.length
      if (!data.length || total > maxCaptureBytes || data.toString('base64') !== f.data)
        throw new Error('Invalid or oversized attachment. Use 64 MiB or less per note.')
      const hash = digest(data),
        blobId = 'capture-' + hash
      if ((mobile || f.hash) && f.hash !== hash) throw new Error('Incomplete transfer. Waiting for the original.')
      retain(this.dir, blobId, data)
      return { name: f.name, mime: f.mime, hash, bytes: data.length, blobId }
    })
    const item: Capture = {
      ...upload,
      ...(submission ? { submission } : {}),
      files,
      mobile,
      revision: 1,
      status: 'processing',
      raw: '',
      suggestions: [],
      dates: [],
      urls: [],
      fields: { title: '', body: '', summary: '', topics: [], selected: [], remember: [] },
    }
    state.entries.unshift(item)
    this.db.tx(() => {
      const rev = state.revision++
      if ((this.db.getKv<Inbox>(INBOX_KEY)?.revision ?? 0) !== rev) throw new Error(conflict)
      for (const file of files)
        this.db.putAssetMeta({
          id: file.blobId,
          kind: 'file',
          bytes: file.bytes,
          mime: file.mime,
          nodeId: null,
          createdAt: Date.now(),
        })
      this.db.putKv(INBOX_KEY, state)
      if (mobile) this.db.putKv('inbox.device.' + item.id, digest(this.channel()))
    })
    this.notify()
    if (!hold) void this.drain()
    return item
  }
  // A relay approval can only consume the matching retained original at its expected Mac revision.
  applyRelay(remote: Capture, revision: number, approve: boolean) {
    const state = this.snapshot()
    const item = state.entries.find((x) => x.id === remote.id)
    if (
      !item ||
      item.revision !== revision ||
      !remote.submission ||
      item.submission?.fingerprint !== remote.submission.fingerprint ||
      item.status === 'filed'
    )
      throw new Error(conflict)
    const { fields, suggestions, raw, dates, urls, clarifications } = remote
    item.prior = [...(item.prior ?? []), item.fields].slice(-10)
    Object.assign(item, { fields, suggestions, raw, dates, urls, clarifications, status: 'review' })
    delete item.error
    item.revision++
    this.save(state)
    if (approve) this.decide({ id: item.id, action: 'approve', revision: item.revision, fields })
  }
  clarify(agent: string, id: string, revision: number, answer: string) {
    const state = this.snapshot()
    const item = state.entries.find((x) => x.id === id && x.submission?.agent === agent)
    if (!item || item.status !== 'review' || !answer.trim() || answer.length > 4000) throw new Error(conflict)
    if (item.clarifications?.includes(answer)) return
    if (item.revision !== revision || (item.clarifications?.length ?? 0) >= 20) throw new Error(conflict)
    item.clarifications = [...(item.clarifications ?? []), answer]
    const copy = structuredClone(item)
    copy.context = [copy.context, ...item.clarifications].join('\n')
    interpret(this.db, copy, state.preferences, item.fields.body)
    for (const suggestion of copy.suggestions) {
      if (!item.suggestions.some((s) => s.id === suggestion.id))
        item.suggestions.push({ ...suggestion, reason: 'From clarification · ' + suggestion.reason })
    }
    item.revision++
    this.save(state)
  }
  original(item: Capture) {
    const { id, text, createdAt, context } = item
    return {
      id,
      text,
      createdAt,
      context,
      files: item.files.map((f) => ({ name: f.name, hash: f.hash, mime: f.mime, data: this.bytes(f).toString('base64') })),
    }
  }
  private bytes(file: Capture['files'][number]) {
    const bytes = readFileSync(join(this.dir, file.blobId))
    if (digest(bytes) !== file.hash) throw new Error('Original unavailable or corrupt. Restore from backup.')
    return bytes
  }
  private async extract(file: Capture['files'][number]) {
    const bytes = this.bytes(file)
    if (file.mime.startsWith('audio/'))
      return (await transcribeLocalMedia({ bytes, mime: file.mime, signal: this.controller?.signal })).text
    if (file.mime === 'application/pdf') return (await extractPdfText(bytes)).text
    if (process.platform !== 'darwin') throw new Error('Open Worldview on Mac to recognize pictures.')
    const helper = process.env.WORLDVIEW_PDF_OCR_HELPER
    const args = ['--photo', join(this.dir, file.blobId)]
    const { stdout } = await execute(
      helper ?? '/usr/bin/swift',
      helper ? args : [fileURLToPath(new URL('../electron/helper-ocr.swift', import.meta.url)), ...args],
      { signal: this.controller?.signal, timeout: 90000, maxBuffer: 4 * 1024 * 1024 },
    )
    return stdout.trim()
  }
  async drain() {
    if (this.running || this.closed) return
    this.running = true
    try {
      while (!this.closed) {
        this.ready()
        const gen = this.db.getReplacementGeneration()
        const item = this.snapshot().entries.findLast((x) => x.status === 'processing')
        if (!item) return
        this.controller = new AbortController()
        const parts = [item.text]
        let error = ''
        for (const file of item.files) {
          try {
            const text = await this.extract(file)
            if (!text.trim()) throw new Error('No legible text. Review the original or retry.')
            parts.push(text)
          } catch (e) {
            error = e instanceof Error ? e.message.slice(0, 350) : 'Extraction failed.'
          }
          if (this.closed || gen !== this.db.getReplacementGeneration()) return
          if (this.controller.signal.aborted) break
        }
        const state = this.snapshot()
        const live = state.entries.find((x) => x.id === item.id)
        if (!live || live.revision !== item.revision || live.status !== 'processing') continue
        live.raw = parts.filter(Boolean).join('\n\n')
        try {
          if (live.raw.length > 500000) throw new Error('Text too long. Split the document into smaller notes.')
          interpret(this.db, live, state.preferences)
        } catch (e) {
          error = e instanceof Error ? e.message : 'Draft could not be prepared.'
        }
        if (error) {
          live.status = 'failed'
          live.error = error
        }
        live.revision++
        this.save(state)
      }
    } catch (e) {
      this.syncError = e instanceof Error ? e.message : 'Capture paused.'
    } finally {
      this.running = false
    }
  }
  decide(input: unknown, mobile = false) {
    this.ready()
    const decision = decisionSchema.parse(input),
      state = this.snapshot()
    const item = state.entries.find((x) => x.id === decision.id)
    if (
      !item ||
      item.revision !== decision.revision ||
      (mobile && !this.pairedHere(item.id)) ||
      !['review', 'failed'].includes(item.status)
    )
      throw new Error(conflict)
    if (decision.action === 'retry') {
      if (item.status !== 'failed') throw new Error(conflict)
      item.status = 'processing'
      delete item.error
      item.revision++
      this.save(state)
      void this.drain()
      return
    }
    const fields = decision.fields
    if (!fields) throw new Error('Missing draft.')
    const selected = item.suggestions.filter((x) => fields.selected.includes(x.id))
    const groups = selected.map((x) => x.group).filter(Boolean)
    if (
      selected.length !== fields.selected.length ||
      new Set(groups).size !== groups.length ||
      fields.remember.some((id) => !selected.some((x) => x.kind === 'person' && id === x.id))
    )
      throw new Error('Choose one match per question.')
    item.fields = fields
    item.status = 'review'
    delete item.error
    item.revision++
    if (decision.action === 'approve') fileCapture(this.db, this.dir, state, item, this.bus)
    else this.save(state)
  }
  async command(request: Record<string, unknown>) {
    this.ready()
    if (request.action === 'create') this.receive(request.upload)
    else if (request.action === 'share') {
      const state = this.snapshot(),
        item = state.entries.find((x) => x.id === request.id)
      if (
        !item ||
        item.mobile ||
        !this.channel() ||
        request.channel !== this.channel() ||
        item.revision !== request.revision ||
        item.status === 'filed'
      )
        throw new Error(conflict)
      this.db.putKv('inbox.device.' + item.id, digest(this.channel()))
      this.notify()
      void this.tick()
    } else if (request.action === 'match') {
      const state = this.snapshot(),
        item = state.entries.find((x) => x.id === request.id)
      if (!item || item.status !== 'review' || item.revision !== request.revision) throw new Error(conflict)
      const query = normalizeName(String(request.query ?? '').slice(0, 100))
      const mention = normalizeName(String(request.mention ?? '').slice(0, 100))
      if (!query || !mention || !normalizeName([item.fields.body, item.context, item.raw].join(' ')).includes(mention))
        throw new Error('Enter a name from this note and a saved contact to search for.')
      const candidates = this.db.crm
        .rows('people', false)
        .filter((p) => !p.mergedIntoId && normalizeName(p.fullName).includes(query))
      if (!candidates.length) throw new Error('No saved contact found. Try a shorter name.')
      if (candidates.length > 10) throw new Error('Use more of the full name to narrow down the matches.')
      const group = 'Who is “' + mention + '”?'
      const incompatible = item.suggestions.filter(
        (x) =>
          x.mention === mention ||
          (x.kind === 'contact' && normalizeName(x.name) === mention) ||
          (x.kind === 'person' && candidates.some((p) => p.id === x.target)),
      )
      const keep = (id: string) => !incompatible.some((x) => x.id === id)
      item.fields.selected = item.fields.selected.filter(keep)
      item.fields.remember = item.fields.remember.filter(keep)
      item.suggestions = item.suggestions.filter((x) => keep(x.id))
      for (const p of candidates)
        item.suggestions.push({
          kind: 'person',
          target: p.id,
          name: p.fullName,
          id: 'person:' + p.id,
          reason: 'Contact search for “' + mention + '” · ' + (p.jobTitle || p.emails[0] || p.fullName),
          mention,
          group,
        })
      item.revision++
      this.save(state)
    } else if (request.action === 'pause') {
      const state = this.snapshot(),
        item = state.entries.find((x) => x.id === request.id)
      if (!item || item.status !== 'processing' || item.revision !== request.revision) throw new Error(conflict)
      if (item === state.entries.findLast((x) => x.status === 'processing')) this.controller?.abort()
      item.status = 'failed'
      item.error = 'Processing paused. Original retained.'
      item.revision++
      this.save(state)
    } else if (request.action === 'pair') {
      this.db.putKv(pairing, request.enabled === true ? this.channel() || randomUUID().replaceAll('-', '').slice(0, 12) : '')
      void this.tick()
    } else if (request.action === 'forget') {
      const state = this.snapshot()
      if (state.revision !== request.revision) throw new Error(conflict)
      state.preferences = state.preferences.filter((_, i) => i !== request.index)
      this.save(state)
    } else if (request.action === 'enhance') {
      const item = this.snapshot().entries.find((x) => x.id === request.id)
      if (!item || item.revision !== request.revision || !['review', 'failed'].includes(item.status))
        throw new Error(conflict)
      const result = await enhance(this.db, item, (i) => this.bytes(item.files[i]), this.env)
      this.ready()
      const state = this.snapshot(),
        live = state.entries.find((x) => x.id === item.id)
      if (!live || live.revision !== item.revision) throw new Error(conflict)
      live.prior = [...(live.prior ?? []), live.fields]
      interpret(this.db, live, state.preferences, result.body)
      Object.assign(live.fields, result)
      delete live.error
      live.revision++
      this.save(state)
    } else this.decide(request)
  }
}
