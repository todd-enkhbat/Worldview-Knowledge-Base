import { employmentStatus } from '../src/crm/affiliationStatus.ts'
import { savedProfileUrl, organizationHomepageHost } from './crmProfileUrls.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { CrmCalendarEvent } from '../src/crm/connectionTypes.ts'
import type { CrmInteraction, CrmSourceRef } from '../src/crm/types.ts'
import type { CrmConnections } from './crmConnections.ts'
import type { SqliteCrmStore } from './crmStore.ts'

export type ReaderCalendar = Pick<CrmConnections, 'status' | 'calendars' | 'events'>
const day = 86_400_000
const matchProvider = (text: string) => {
  const domains = (text.match(/https?:\/\/[^\s<>"']+/gi) ?? []).flatMap(link => {
    try { return [new URL(link).hostname.toLowerCase()] } catch { return [] }
  })
  const host = text.includes('@') && !text.includes(' ') ? text.split('@').at(-1)?.toLowerCase() : undefined
  if (host) domains.push(host)
  const hasDomain = (name: string) => domains.some(domain => domain === name || domain.endsWith('.' + name))
  return hasDomain('lu.ma') || hasDomain('luma.com') ? 'Luma' : hasDomain('partiful.com') ? 'Partiful' : null
}
const eventProvider = (record: CrmInteraction) =>
  record.sourceRefs.some(ref => ref.provider === 'luma') ? 'Luma' :
  record.sourceRefs.some(ref => ref.provider === 'partiful') ? 'Partiful' :
  matchProvider(record.sourceRefs.map(ref => ref.url).join(' ')) ??
  (record.sourceRefs.some(ref => ref.provider === 'google-calendar') ? 'Google Calendar' : 'Saved')
const reusable = (record: CrmInteraction) => record.archivedAt === null && record.status !== 'cancelled' &&
  (record.type === 'event' || record.sourceRefs.some(ref => /calendar|ics|luma|partiful/.test(ref.provider)))
const refFor = (event: CrmCalendarEvent, now: number): CrmSourceRef => ({
  provider: 'google-calendar', accountId: event.accountId, externalId: `${event.calendarId}:${event.id}`, observedAt: now,
  ...(event.htmlLink ? { url: event.htmlLink } : {}),
})
const identityFor = (event: CrmCalendarEvent, now: number): CrmSourceRef | null => event.iCalUID ? {
  provider: 'calendar-uid', accountId: '', externalId: createHash('sha256').update(`${event.iCalUID}:${Date.parse(event.originalStartTime) || event.startAt}`).digest('hex'), observedAt: now,
} : null

type Suggestion = {
  id: string; title: string; date: number | null; allDay: boolean; source: string; calendar?: string; matched: boolean; matchReason?: string
}
type Choice = { refs: CrmSourceRef[]; row: Suggestion; endAt: number | null; timezone: string }
type Scope = { key: string; type: 'person' | 'company'; id: string }

export class ReaderEvents {
  private readonly cursors = new Map<string, { scope: string; query: string; expires: number; before: number; calendars: Array<{ accountId: string; calendarId: string; label: string; min: string; max: string; pageToken?: string }>; tasks: Array<{ accountId: string; calendarId: string; label: string; min: string; max: string; pageToken?: string }> }>()
  private readonly choices = new Map<string, { scope: string; expires: number; choice: Choice }>()
  private readonly store: SqliteCrmStore
  private readonly google?: ReaderCalendar
  constructor(store: SqliteCrmStore, google?: ReaderCalendar) {
    this.store = store
    this.google = google
  }

  async suggestions(scope: Scope, now: number, online: boolean, current: () => void, options: { query?: unknown; cursor?: unknown } = {}) {
    const query = typeof options.query === 'string' ? options.query.trim().slice(0, 300) : ''
    const cursor = typeof options.cursor === 'string' ? this.cursors.get(options.cursor) : undefined
    if (options.cursor && (!cursor || cursor.scope !== scope.key || cursor.query !== query || cursor.expires <= now)) throw new Error('This event search expired. Refresh to continue.')
    const linked = (record: CrmInteraction) => (scope.type === 'person' ? record.personIds : record.companyIds).includes(scope.id)
    const company = scope.type === 'company' ? this.store.get('companies', scope.id) : undefined
    const person = scope.type === 'person' ? this.store.get('people', scope.id) : undefined
    const team = company ? this.store.rows('people', false).filter(contact => !contact.mergedIntoId &&
      (contact.companyIds.includes(company.id) || contact.affiliations?.some(role =>
        role.organizationId === company.id && role.kind === 'employment' && employmentStatus(role) === 'current'))) : []
    const teamIds = new Set(team.map(contact => contact.id))
    const addresses = new Set([...(company?.emails ?? person?.emails ?? []), ...team.flatMap(contact => contact.emails)]
      .map(address => address.trim().toLowerCase()).filter(Boolean))
    const domain = company?.domain && organizationHomepageHost(savedProfileUrl(company.domain))
    const workDomain = domain && !/^(?:gmail|googlemail|outlook|hotmail|live|icloud|yahoo|aol|protonmail)\.com$/.test(domain) ? domain : ''
    const words = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    const name = company && words(company.name)
    const namedInTitle = (title: string) => name && name.length >= 3 && (' ' + words(title) + ' ').includes(' ' + name + ' ')
    const records = this.store.rows('interactions', false).filter(reusable)
    const saved: Suggestion[] = records.filter(record => !linked(record) && query.toLowerCase().split(/\s+/).every(word => (record.title + ' ' + record.body).toLowerCase().includes(word))).map(record => ({
      id: `saved:${record.id}`, title: record.title, date: record.startAt, allDay: record.allDay,
      source: eventProvider(record), matched: record.personIds.some(id => teamIds.has(id)) || !!namedInTitle(record.title),
      matchReason: record.personIds.some(id => teamIds.has(id)) ? 'Linked to a company contact' : namedInTitle(record.title) ? 'Company in event title' : undefined,
    }))
    const sort = (a: Suggestion, b: Suggestion) => Number(b.matched) - Number(a.matched) ||
      Math.abs((a.date ?? now) - now) - Math.abs((b.date ?? now) - now)
    if (!online || !this.google) return { events: saved.sort(sort), calendarStatus: 'local' }
    const google = this.google
    const before = cursor?.before ?? now - 45 * day
    const timeMin = query ? '' : new Date(before).toISOString()
    const timeMax = new Date(now + 30 * day).toISOString()
    const found = new Map<string, Choice>()
    let incomplete = false
    const accounts = await google.status().then(result =>
      result.accounts.filter(account => account.connected && account.capabilities.includes('calendar'))
    ).catch(() => { incomplete = true; return [] })
    const tasks = cursor ? cursor.tasks.map(task => ({ ...task })) : (await Promise.all(accounts.map(async account => {
      try {
        const { calendars, complete } = await google.calendars(account.id)
        if (!complete) incomplete = true
        return calendars.filter(calendar => calendar.accessRole !== 'freeBusyReader' && calendar.accessRole !== 'none').map(calendar => ({
          accountId: account.id, calendarId: calendar.id, label: calendar.summary + ' · ' + (account.email || account.label), min: timeMin, max: timeMax, pageToken: undefined as string | undefined,
        }))
      } catch { incomplete = true; return [] }
    }))).flat()
    const calendars = cursor?.calendars ?? tasks
    const remaining: typeof tasks = []
    await Promise.all(tasks.map(async task => {
      try {
        const page = await google.events({ accountId: task.accountId, calendarId: task.calendarId,
          timeMin: task.min, timeMax: task.max, pageToken: task.pageToken, query, allHistory: !!query, orderBy: 'startTime' })
        if (page.nextPageToken) remaining.push({ ...task, pageToken: page.nextPageToken })
            for (const event of page.events) {
              if (event.status === 'cancelled' || !event.id || event.startAt === null) continue
              const ref = refFor(event, now), identity = identityFor(event, now)
              const key = identity?.externalId || `${task.accountId}:${ref.externalId}`
              const participants = [event.organizer, ...event.attendees].map(entry => entry.email.trim().toLowerCase())
              const reason = participants.some(email => addresses.has(email)) ? 'Contact email matched'
                : workDomain && participants.some(email => email.endsWith('@' + workDomain)) ? 'Company email domain matched'
                : namedInTitle(event.title) ? 'Company in event title' : undefined
              const matched = !!reason
              const previous = found.get(key)
              if (previous) {
                previous.refs.push(ref)
                previous.row.matched ||= matched
                previous.row.matchReason ??= reason
                continue
              }
              const raw = event.raw
              const location = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw.location : ''
              const provider = matchProvider(event.organizer.email) ?? matchProvider(`${event.body} ${location ?? ''}`)
              const refs = identity ? [identity, ref] : [ref]
              if (provider) refs.push({ provider: provider.toLowerCase(), accountId: '', externalId: key, observedAt: now })
              found.set(key, {
                refs, endAt: event.endAt, timezone: event.timezone,
                row: { id: '', title: event.title, date: event.startAt, allDay: event.allDay,
                  calendar: task.label, source: provider ?? 'Google Calendar', matched, matchReason: reason },
              })
            }
      } catch { incomplete = true }
    }))
    let nextCursor: string | null = null
    const nextBefore = before - 365 * day
    if (!query && !remaining.length && before > Date.UTC(1900, 0, 1)) {
      remaining.push(...calendars.map(task => ({ ...task, min: new Date(nextBefore).toISOString(), max: new Date(before).toISOString(), pageToken: undefined })))
    }
    if (remaining.length) {
      nextCursor = randomUUID()
      this.cursors.set(nextCursor, { scope: scope.key, query, expires: now + 30 * 60_000,
        calendars, before: !query && remaining.every(task => task.max === new Date(before).toISOString()) ? nextBefore : before, tasks: remaining })
    }
    for (const [key, value] of this.cursors) if (value.expires <= now || this.cursors.size > 1000) this.cursors.delete(key)
    current()
    const savedById = new Map(saved.map(row => [row.id, row]))
    const remote = [...found.values()].sort((a, b) => sort(a.row, b.row)).flatMap(choice => {
      const existing = choice.refs.flatMap(ref => this.store.findBySource('interactions', ref))
      if (existing.length) {
        for (const item of existing) {
          const row = savedById.get(`saved:${item.id}`)
          if (row && choice.row.matched) { row.matched = true; row.matchReason ??= choice.row.matchReason }
        }
        return []
      }
      const key = `calendar:${createHash('sha256').update(scope.key + ':' + choice.refs[0].externalId).digest('hex')}`
      this.choices.set(key, { scope: scope.key, expires: now + 30 * 60_000, choice })
      return [{ ...choice.row, id: key }]
    })
    for (const [key, item] of this.choices) {
      if (item.expires <= now) this.choices.delete(key)
    }
    return { events: [...saved, ...remote].sort(sort), nextCursor, calendarStatus: incomplete ? 'partial' : accounts.length ? 'complete' : 'disconnected' }
  }

  link(scope: Scope, key: string, requestId: string, now: number, changed: () => void) {
    const relation = scope.type === 'person' ? 'personIds' : 'companyIds'
    if (key.startsWith('saved:')) {
      const record = this.store.get('interactions', key.slice(6))
      if (!record || !reusable(record)) throw new Error('This event is unavailable. Refresh the suggestions.')
      if (record[relation].includes(scope.id)) return
      const result = this.store.command({
        requestId, operation: 'update', collection: 'interactions', id: record.id, expectedRecordRevision: record.revision,
        patch: {
          [relation]: [...record[relation], scope.id],
          ...(record.attendanceConfirmed ? { confirmedPersonIds: record.confirmedPersonIds ?? record.personIds } : {}),
        },
      }, 'reader-organization')
      if (!result.replayed) changed()
      return
    }
    const entry = this.choices.get(key)
    if (entry?.scope !== scope.key || entry.expires <= now) throw new Error('This calendar suggestion expired. Refresh the suggestions.')
    const { row, endAt, timezone, refs } = entry.choice
    const result = this.store.command({
      requestId, operation: 'log_calendar',
      record: { title: row.title, type: 'event', [relation]: [scope.id], sourceRefs: refs,
        startAt: row.date, endAt, timezone, allDay: row.allDay },
    }, 'reader-organization')
    if (!result.replayed) changed()
  }
}
