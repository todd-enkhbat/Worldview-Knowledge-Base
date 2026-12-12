import {request} from './request.ts'
import { hash } from './model.ts'
import type { Relay } from './relay.ts'
import { reason } from './http.ts'

type Pending = { agent?: string; digest: string; expires: number; reply: string }
// The fixed private worksheet is a mailbox. Sheet edits can never approve or change access.
export function processRows(relay: Relay, key: string, rows: unknown[][], now: number) {
  const p = relay.agent(key)
  const updates: { range: string; values: string[][] }[] = []
  const state = relay.store.recent<Pending & { id: string }>('drive')
  const expired = new Set(state.filter((s) => s.expires <= now).map((s) => s.id))
  rows.forEach((row, i) => {
    const [id, raw, reply, expires] = row
    if (!row.length) return
    const range = 'Requests!A' + (i + 2) + ':D' + (i + 2)
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(id) || typeof raw !== 'string') return
    const previous = relay.store.get<Pending>('drive', id)
    if (expired.has(id) || (Number(expires) > 0 && Number(expires) <= now)) {
      updates.push({ range, values: [['', '', '', '']] })
      return
    }
    const digest = hash(raw)
    let result = previous
    if (!previous) {
      let response: unknown
      try {
        if (!p) throw Error('Access denied.')
        const { op, args } = request.parse(JSON.parse(raw))
        const output = relay.call(p, op, { ...args, limit: 4, requestId: id })
        response = Array.isArray(output) ? output.slice(0, 8) : output
        relay.audit(p, op, true)
      } catch (e) {
        response = { error: reason(e) }
        if (p) relay.audit(p, 'drive', false)
      }
      let encoded = JSON.stringify(response)
      if (encoded.length > 14000) encoded = JSON.stringify({ error: 'Narrow the question or use Worldview directly.' })
      result = { agent: p?.id, digest, reply: encoded, expires: now + 86400000 }
      relay.store.put('drive', id, { ...result, id })
    }
    if (!result) return
    const value =
      !p || result.agent !== p.id
        ? '{"error":"Drive access is disabled."}'
        : result.digest !== digest
          ? '{"error":"Use a new ID for changed input."}'
          : result.reply
    if (reply !== value || Number(expires) !== result.expires)
      updates.push({ range: 'Requests!C' + (i + 2) + ':D' + (i + 2), values: [[value, String(result.expires)]] })
  })
  for (const id of expired) if (!rows.some((r) => r[0] === id)) relay.store.remove('drive', id)
  return updates
}
export async function googleToken(env: NodeJS.ProcessEnv) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: env.WORLDVIEW_GOOGLE_ID!,
      client_secret: env.WORLDVIEW_GOOGLE_SECRET!,
      refresh_token: env.WORLDVIEW_GOOGLE_REFRESH!,
    }),
  })
  if (!response.ok) throw Error('Check Google authorization.')
  const token = (await response.json()) as { scope?: string; access_token: string }
  if (token.scope && token.scope !== 'https://www.googleapis.com/auth/drive.file')
    throw Error('Use a dedicated drive.file grant.')
  return token.access_token
}
export function driveWorker(relay: Relay, env: NodeJS.ProcessEnv) {
  const id = env.WORLDVIEW_SHEET
  if (!id) return
  if (
    !/^[\w-]+$/.test(id) ||
    !env.WORLDVIEW_GOOGLE_REFRESH ||
    !env.WORLDVIEW_GOOGLE_ID ||
    !env.WORLDVIEW_GOOGLE_SECRET ||
    !env.WORLDVIEW_DRIVE_TOKEN
  )
    throw Error('Complete the private Drive settings.')
  let busy = false,
    token = '',
    expires = 0
  async function tick() {
    if (busy) return
    busy = true
    try {
      if (Date.now() >= expires) {
        token = await googleToken(env)
        expires = Date.now() + 3000000
      }
      async function google(url: string, body?: object) {
        const res = await fetch(url, {
          headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
          method: body ? 'POST' : 'GET',
          body: body ? JSON.stringify(body) : undefined,
          redirect: 'error',
          signal: AbortSignal.timeout(20000),
        })
        if (!res.ok) {
          expires = 0
          throw Error()
        }
        return await res.json()
      }
      const file = (await google(
        'https://www.googleapis.com/drive/v3/files/' + id + '?fields=shared,ownedByMe,trashed,mimeType',
      )) as Record<string, unknown>
      if (
        file.shared !== false ||
        file.ownedByMe !== true ||
        file.trashed !== false ||
        file.mimeType !== 'application/vnd.google-apps.spreadsheet'
      )
        throw Error()
      const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + id + '/values'
      const { values } = (await google(url + '/Requests!A2:D?valueRenderOption=FORMULA')) as { values?: unknown[][] }
      const data = processRows(relay, env.WORLDVIEW_DRIVE_TOKEN!, values ?? [], Date.now())
      if (data.length) await google(url + ':batchUpdate', { valueInputOption: 'RAW', data })
      relay.store.put('meta', 'drive', { at: Date.now(), ok: !!relay.agent(env.WORLDVIEW_DRIVE_TOKEN!) })
    } catch {
      relay.store.put('meta', 'drive', { at: Date.now(), ok: false })
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), 15000)
  void tick()
  return timer
}
