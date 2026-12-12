import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { CaptureInbox } from '../captureInbox.ts'
import type { GoogleDriveConnection } from '../connections/googleDrive.ts'
import { mailboxHeader, type DriveThread } from '../connections/driveInbox.ts'
import { localCapture, localTools } from './local.ts'
import { definitions, permitted, recall, type Principal } from './model.ts'
import { request } from './request.ts'
import { projection } from './projection.ts'

export const mailboxConfig = z
  .object({
    version: z.literal(1),
    workspace: z.string(),
    id: z.string().regex(/^[\w-]{10,256}$/),
    account: z.string().regex(/^[a-f0-9]{64}$/),
    read: z.array(z.enum(['memory', 'people'])).max(2),
  })
  .strict()
type Config = z.infer<typeof mailboxConfig>
const task = request.extend({ requestId: z.uuid() })
const prefix = mailboxHeader + '\n'
const receipt = 'Worldview receipt\n'
const client = (config: Config) => ({
  id: 'private-drive-' + config.id,
  name: 'Worldview on ChatGPT',
  worldId: 'local',
  allowInbox: true,
})

// Comments are untrusted. Only the signed-in owner's request on the exact private file can be handled.
// Drive cannot publish, change permissions, call arbitrary MCP tools, or supply attachments.
export function answer(inbox: CaptureInbox, config: Config, input: unknown) {
  const { requestId, op, args } = task.parse(input)
  const agent = client(config)
  if (op === 'get_inbox') {
    return inbox
      .snapshot()
      .entries.filter((e) => e.submission?.agent === agent.id && e.status !== 'filed')
      .slice(0, 5)
      .map((e) => ({ id: e.id, revision: e.revision, phase: e.status, title: e.fields.title }))
  }
  if (op === 'answer_clarification') {
    inbox.clarify(agent.id, z.uuid().parse(args.id), z.int().parse(args.revision), z.string().parse(args.text))
  }
  if (op === 'answer_clarification' || localTools.some((t) => t.name === op)) {
    const result = localCapture(inbox, agent, op === 'answer_clarification' ? 'get_capture_status' : op, {
      ...args,
      requestId,
    })
    const item = inbox.snapshot().entries.find((e) => e.id === result.id)
    const question = item?.status === 'review' ? item.suggestions.find((s) => s.group)?.group : undefined
    return { ...result, question }
  }
  const principal: Principal = { ...agent, scopes: config.read }
  if (!definitions(principal).some((tool) => tool.name === op) || (!args.query?.trim() && !args.id))
    throw Error('Supply a specific allowed lookup.')
  const { rows } = projection(inbox.db, join(config.workspace, 'blobs'), new Set(config.read))
  return recall(op, { ...args, limit: 3 }, permitted(rows, principal))
}

export function respond(inbox: CaptureInbox, config: Config, thread: DriveThread) {
  if (!thread.author.me || thread.deleted || thread.resolved || !thread.content?.startsWith(prefix)) return
  if (thread.replies?.some((r) => r.author.me && !r.deleted && r.content?.startsWith(receipt))) return
  const raw = thread.content.slice(prefix.length)
  let requestId: string | undefined
  let result: unknown
  try {
    if (raw.length > 3800) throw Error()
    const data = JSON.parse(raw)
    requestId = z.uuid().parse(data.requestId)
    result = answer(inbox, config, data)
  } catch {
    result = { error: 'Request unavailable. Check the operation, permissions, draft revision and request ID in Worldview.' }
  }
  // Google mentions must never be produced by snippets or other untrusted user text.
  const json = JSON.stringify({ requestId, result }).replaceAll('@', '\\u0040').replaceAll('+', '\\u002b')
  return (
    receipt +
    (json.length <= 3800
      ? json
      : JSON.stringify({ requestId, result: { error: 'Narrow the lookup or open Worldview on Mac.' } }))
  )
}

export function macMailbox(inbox: CaptureInbox, drive: Pick<GoogleDriveConnection, 'privateInbox' | 'status'>, dir: string) {
  const path = join(dir, 'connections', 'worldview-inbox.private.json')
  if (!existsSync(path)) return
  const initial = readFileSync(path, 'utf8')
  const config = mailboxConfig.parse(JSON.parse(initial))
  if (config.workspace !== dir) throw Error('This inbox belongs to another Mac workspace.')
  let closed = false,
    busy = false,
    checkedAt = 0,
    error = '',
    retryAfter = 0
  const generation = inbox.db.getReplacementGeneration()
  const active = () =>
    !closed &&
    inbox.db.getReplacementGeneration() === generation &&
    inbox.db.getSettings()?.firstRunComplete &&
    inbox.db.getKv('importInProgress') === undefined &&
    readFileSync(path, 'utf8') === initial
  async function tick(manual = false) {
    if (busy || closed || (!manual && Date.now() < retryAfter)) return
    busy = true
    try {
      if (!active()) throw Error()
      if (!(await drive.status()).connected) {
        error = 'Connect Google Drive in Sources to resume the ChatGPT inbox.'
        return
      }
      const api = drive.privateInbox(config.account)
      const threads = await api.threads(config.id)
      let sent = 0
      for (const thread of threads.reverse()) {
        if (!active()) throw Error()
        const message = respond(inbox, config, thread)
        if (message) {
          await api.respond(config.id, thread.id, message)
          if (++sent >= 8) break
        }
      }
      if (!active()) throw Error()
      checkedAt = Date.now()
      error = ''
      retryAfter = 0
    } catch {
      error = 'Couldn’t reach the private inbox. Check your connection and Google file access.'
      retryAfter = Date.now() + 60000
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), 15000)
  timer.unref()
  void tick()
  return {
    tick,
    status: () => ({ checkedAt, busy, error }),
    close() {
      closed = true
      clearInterval(timer)
    },
  }
}
