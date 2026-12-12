import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { captureSchema } from '../../src/capture/inbox.ts'
import type { CaptureInbox } from '../captureInbox.ts'
import { hash, type Memory } from './model.ts'
import { projection } from './projection.ts'
import type { Parcel } from './relay.ts'

type QueueEntry = { id: string; revision: number; phase: Parcel['phase']; macRevision?: number; mirroredRevision?: number }
type Send = <T>(op: string, input?: unknown) => Promise<T>
async function reconcile(inbox: CaptureInbox, q: QueueEntry, send: Send, include: Set<string>) {
  const current = () => inbox.snapshot().entries.find((i) => i.id === q.id)
  let local = current()
  if (local && local.revision === q.macRevision && q.revision === q.mirroredRevision) return
  const d = await send<Parcel>('pull', { id: q.id })
  const remote = captureSchema.parse(d.item)
  if (remote.id !== q.id || !remote.submission || remote.revision !== q.revision || d.phase === 'filed') return
  const pending = d.phase === 'waiting'
  if (!local) {
    if (d.macRevision !== undefined) throw Error('Mac copy missing. Check workspace recovery.')
    const files = []
    for (const f of remote.files) {
      const { data } = await send<{ data: string }>('original', { id: remote.id, hash: f.hash })
      files.push({ ...f, data })
    }
    inbox.receive({ ...remote, files }, false, remote.submission, !pending)
    local = current()!
  }
  if (local.submission?.fingerprint !== remote.submission.fingerprint) throw Error('Original mismatch.')
  if (pending && local.status === 'processing') return
  const macChanged = d.macRevision !== undefined ? local.revision !== d.macRevision : local.revision > 1
  const remoteChanged = q.mirroredRevision !== q.revision
  const alreadyMirrored =
    local.status === 'review' &&
    d.phase === 'review' &&
    JSON.stringify(local.fields) === JSON.stringify(remote.fields) &&
    JSON.stringify(local.clarifications) === JSON.stringify(remote.clarifications)
  let conflict = macChanged && remoteChanged && !pending && !alreadyMirrored
  if (remoteChanged && !pending && !conflict && !alreadyMirrored && local.status !== 'filed') {
    try {
      inbox.applyRelay(remote, local.revision, d.phase === 'approved')
    } catch {
      conflict = true
    }
  }
  const item = current()!
  // Raw extraction may have produced new matches from Mac-only data.
  const allowed = item.suggestions.filter((s) => {
    if (s.kind === 'company' || s.kind === 'person') return include.has('people')
    if (s.kind === 'project' || s.kind === 'note') return include.has('memory')
    return true
  })
  if (allowed.length !== item.suggestions.length) {
    const ids = new Set(allowed.map((s) => s.id))
    item.suggestions = allowed
    item.fields.selected = item.fields.selected.filter((id) => ids.has(id))
    item.fields.remember = item.fields.remember.filter((id) => ids.has(id))
    delete item.prior
  }
  await send('ack', { id: q.id, revision: q.revision, item, conflict })
}
type Status = { syncedAt: number; bytes: number; records: number; clients: { name: string; expires: number }[] }
export async function synchronize(inbox: CaptureInbox, dir: string, include: Set<string>, send: Send) {
  const queue = await send<QueueEntry[]>('queue')
  let blocked = 0
  for (const q of queue) {
    try {
      await reconcile(inbox, q, send, include)
    } catch {
      blocked++
    }
  }
  const { rows, assets, skipped } = projection(inbox.db, dir, include)
  const byHash = new Map(rows.map((r) => [hash(JSON.stringify(r)), r]))
  const manifest = await send<{ batch: string; records: string[]; assets: string[] }>('manifest', {
    records: [...byHash.keys()],
    assets: [...assets.keys()],
  })
  const batch = manifest.batch
  let changed: Memory[] = [],
    bytes = 0
  for (const id of manifest.records) {
    const row = byHash.get(id)
    if (!row) throw Error('Unknown record requested.')
    changed.push(row)
    bytes += Buffer.byteLength(JSON.stringify(row))
    if (bytes >= 2 * 1024 * 1024) {
      await send('records', { batch, rows: changed })
      changed = []
      bytes = 0
    }
  }
  if (changed.length) await send('records', { batch, rows: changed })
  for (const key of manifest.assets) {
    const path = assets.get(key)
    if (!path) throw Error('Unknown media requested.')
    const file = readFileSync(path)
    if (hash(file) !== key) throw Error('Original changed during transfer.')
    await send('asset', { batch, hash: key, data: file.toString('base64') })
  }
  const summary = await send<Status>('finish', { batch })
  return { ...summary, skipped, blocked }
}
export function macBridge(inbox: CaptureInbox, workspace: string, env: NodeJS.ProcessEnv = process.env) {
  const origin = env.WORLDVIEW_RELAY_URL,
    token = env.WORLDVIEW_SYNC_TOKEN
  if (!origin || !token || !env.WORLDVIEW_SYNC_WORKSPACE || resolve(env.WORLDVIEW_SYNC_WORKSPACE) !== resolve(workspace))
    return
  const url = new URL(origin)
  if (
    url.origin !== origin ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
    token.length < 40
  )
    throw Error('Check the private relay settings.')
  const include = new Set(
    (env.WORLDVIEW_SYNC_INCLUDE ?? '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean),
  )
  const controller = new AbortController()
  let summary: Awaited<ReturnType<typeof synchronize>> | undefined
  let error = '',
    busy = false
  async function tick() {
    if (busy || controller.signal.aborted) return
    busy = true
    const gen = inbox.db.getReplacementGeneration()
    const ready = () => {
      controller.signal.throwIfAborted()
      if (
        gen !== inbox.db.getReplacementGeneration() ||
        !inbox.db.getSettings()?.firstRunComplete ||
        inbox.db.getKv('importInProgress') !== undefined
      )
        throw Error('Workspace changed.')
    }
    try {
      ready()
      summary = await synchronize(inbox, join(workspace, 'blobs'), include, async <T>(op: string, input: unknown = {}) => {
        ready()
        const res = await fetch(origin + '/sync/' + op, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
          body: JSON.stringify(input),
          redirect: 'error',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]),
        })
        if (!res.ok) throw Error('Sync paused.')
        const result = (await res.json()) as T
        ready()
        return result
      })
      error = ''
    } catch {
      error = 'Sync paused. Check the network, workspace and Mac key. Retrying automatically.'
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), 60000)
  timer.unref()
  void tick()
  return {
    tick,
    status: () => ({ enabled: true, origin, busy, error, include: [...include], ...summary }),
    close() {
      clearInterval(timer)
      controller.abort()
    },
  }
}
