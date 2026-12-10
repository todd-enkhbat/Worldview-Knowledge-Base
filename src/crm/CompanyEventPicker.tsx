import { useEffect, useRef, useState } from 'react'
import { crmGet, crmPost, crmMessage, notifyCrmChanged } from './client.ts'

interface EventChoice {
  id: string
  title: string
  date: number | null
  allDay: boolean
  source: string
  calendar?: string
  matched: boolean
  matchReason?: string
}
interface Suggestions { events: EventChoice[]; calendarStatus: string; nextCursor?: string | null }

export function CompanyEventPicker({ companyId, disabled, onChanged }: {
  companyId: string; disabled: boolean; onChanged: () => void
}) {
  const path = 'companies/' + encodeURIComponent(companyId) + '/events'
  const [events, setEvents] = useState<EventChoice[]>([])
  const [query, setQuery] = useState(''), [source, setSource] = useState('')
  const [message, setMessage] = useState(''), [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true), [pending, setPending] = useState('')
  const [epoch, setEpoch] = useState(0), [limit, setLimit] = useState(5)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [browseAll, setBrowseAll] = useState(false)
  const attempts = useRef(new Map<string, string>())
  const attached = useRef(new Set<string>())

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoading(true)
    setNotice('')
    async function load() {
      try {
        const local = await crmGet<Suggestions>(path, { signal })
        if (signal.aborted) return
        setEvents(local.events.filter(event => !attached.current.has(event.id)))
        const online = await crmGet<Suggestions>(path + '?online=true&query=' + encodeURIComponent(query.trim()), { signal })
        if (signal.aborted) return
        setNextCursor(online.nextCursor ?? null)
        setEvents(online.events.filter(event => !attached.current.has(event.id)))
        if (online.calendarStatus === 'partial') setNotice('Some calendars could not refresh.')
        if (online.calendarStatus === 'disconnected') setNotice('Connect a calendar in Connections to see more events.')
      } catch (error) {
        if (!signal.aborted) setNotice(crmMessage(error))
      } finally { if (!signal.aborted) setLoading(false) }
    }
    const timer = setTimeout(() => void load(), query ? 300 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [path, epoch, query])

  async function loadMore() {
    if (!nextCursor || loading) return
    setLoading(true)
    try {
      const page = await crmGet<Suggestions>(path + '?online=true&query=' + encodeURIComponent(query.trim()) + '&cursor=' + encodeURIComponent(nextCursor))
      setEvents(previous => [...new Map([...previous, ...page.events].map(row => [row.id, row])).values()])
      setNextCursor(page.nextCursor ?? null)
      setLimit(old => old + 20)
    } catch (error) { setNotice(crmMessage(error)) }
    finally { setLoading(false) }
  }

  async function attach(event: EventChoice) {
    if (disabled || pending) return
    setPending(event.id)
    setMessage('')
    const requestId = attempts.current.get(event.id) ?? crypto.randomUUID()
    attempts.current.set(event.id, requestId)
    try {
      await crmPost(path, { eventId: event.id, requestId })
      attached.current.add(event.id)
      attempts.current.delete(event.id)
      setEvents(previous => previous.filter(row => row.id !== event.id))
      setMessage('Attached ' + event.title + '.')
      notifyCrmChanged()
      onChanged()
    } catch (error) { setMessage(crmMessage(error)) }
    finally { setPending('') }
  }

  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const suggestedOnly = !browseAll && !source && !words.length
  const visible = events.filter(event => (!suggestedOnly || event.matched) && (!source || source === event.source) )
  return <section className="crm-event-picker" aria-label="Find an event">
    <div className="crm-event-search"><input type="search" aria-label="Search company events" placeholder="Search events or calendars…" value={query} onChange={e => { setQuery(e.target.value); setLimit(5) }} />
      <select aria-label="Event source" value={source} onChange={e => { setSource(e.target.value); setLimit(5) }}>
        <option value="">All sources</option>{['Google Calendar', 'Luma', 'Partiful', 'Saved'].map(label => <option key={label}>{label}</option>)}
      </select></div>
    {!!visible.length && <ul style={{maxHeight:360,overflowY:'auto'}} onScroll={event => { const list=event.currentTarget; if(list.scrollTop+list.clientHeight>=list.scrollHeight-60) { if(visible.length>limit)setLimit(old=>old+20);else void loadMore() } }}>{visible.slice(0, limit).map(event => <li key={event.id}><div>
      <strong>{event.title}</strong>
      <small>{event.date !== null ? new Date(event.date).toLocaleString(undefined, { month: 'short', day: 'numeric', ...(event.allDay ? { timeZone: 'UTC' } : { hour: 'numeric', minute: '2-digit' }) }) + ' · ' : ''}{event.source}</small>
      {event.matchReason && <small className="crm-event-reason">{event.matchReason}</small>}
    </div><button type="button" className="crm-button" disabled={disabled || !!pending} aria-label={'Attach ' + event.title} onClick={() => void attach(event)}>{pending === event.id ? 'Attaching…' : 'Attach'}</button></li>)}</ul>}
    {!visible.length && !loading && <p>{query || source ? 'No matching events.' : suggestedOnly ? 'No events matched this company yet.' : 'No existing events found.'}</p>}
    <footer>{suggestedOnly && events.some(event => !event.matched) && <button className="crm-link-button" onClick={() => setBrowseAll(true)}>Browse all events</button>}
      {browseAll && !query && !source && <button className="crm-link-button" onClick={() => setBrowseAll(false)}>Company matches</button>}
      {nextCursor && visible.length <= limit && <button className="crm-link-button" disabled={loading} onClick={() => void loadMore()}>Load older events</button>}
      {visible.length > limit && <button className="crm-link-button" onClick={() => setLimit(old => old + 20)}>Show more events</button>}
      <button className="crm-link-button" disabled={loading} onClick={() => setEpoch(old => old + 1)}>Refresh</button></footer>
    <p role="status">{message || (loading ? 'Checking calendars…' : notice)}</p>
  </section>
}
