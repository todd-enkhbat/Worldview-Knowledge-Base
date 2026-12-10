import { mountCrmEditor } from './rich-text.js'
const sources = ['All events', 'Google Calendar', 'Luma', 'Partiful', 'Saved']
const providerMarks = {
  'Google Calendar': ['31', 'google'],
  Luma: ['✳', 'luma'],
  Partiful: ['P', 'partiful'],
  Saved: ['W', 'saved'],
}
const kinds = [['event', 'Event'], ['meeting', 'Meeting'], ['call', 'Call'], ['email', 'Email'], ['message', 'Message'], ['introduction', 'Introduction']]

export function renderReaderEvents(panel, { request, save, state, entityType, onEditor = () => {} }) {
  const doc = panel.ownerDocument
  const element = (tag, content = '', className = '') => {
    const item = doc.createElement(tag)
    item.textContent = content
    item.className = className
    return item
  }
  const action = (label, handler, className = '') => {
    const item = element('button', label, className)
    item.type = 'button'
    item.addEventListener('click', handler)
    return item
  }
  const label = (caption, control) => {
    const field = element('label', caption)
    field.append(control)
    return field
  }
  const choices = (caption, values, selected, change) => {
    const group = element('div', '', 'reader-event-choices')
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', caption)
    const buttons = values.map(([value, text]) => action(text, () => {
      buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(values[index][0] === value)))
      change(value)
    }))
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(values[index][0] === selected)))
    group.append(...buttons)
    return group
  }

  const picker = element('section', '', 'reader-event-picker')
  const title = element('h3', 'Find an event')
  const header = element('header', '', 'reader-event-header')
  const results = element('ul', '', 'reader-event-results')
  const feedback = element('p', '', 'reader-event-feedback')
  feedback.setAttribute('role', 'status')
  const form = element('form', '', 'reader-event-form')
  form.hidden = true
  const showForm = action('New event', () => {
    form.hidden = !form.hidden
    browse.hidden = !form.hidden
    showForm.setAttribute('aria-expanded', String(!form.hidden))
    showForm.textContent = form.hidden ? 'New event' : 'Find an event'
    title.textContent = form.hidden ? 'Find an event' : 'New event'
    if (!form.hidden) {
      yesterday = new Date()
      yesterday.setDate(yesterday.getDate() - 1)
      subject.focus()
    }
  }, 'reader-event-primary')
  showForm.setAttribute('aria-expanded', 'false')
  header.append(title, showForm)

  const subject = element('input')
  subject.required = true
  subject.maxLength = 300
  subject.placeholder = 'Coffee, conference, or meeting'
  const dateInput = element('input')
  dateInput.type = 'datetime-local'
  const dateField = label('Date and time', dateInput)
  dateField.hidden = true
  let timing = 'today', kind = 'event', yesterday = new Date()
  const dateChoices = choices('When', [['today', 'Today'], ['yesterday', 'Yesterday'], ['custom', 'Pick date & time']], timing, value => {
    timing = value
    dateField.hidden = value !== 'custom'
    dateInput.required = !dateField.hidden
    if (!dateField.hidden) dateInput.focus()
  })
  const notes = element('details')
  const editorHost = element('div')
  const body = mountCrmEditor(editorHost, { label: 'Interaction context' })
  onEditor(body)
  notes.append(element('summary', 'Add context'), editorHost)
  const submit = element('button', 'Create & attach', 'reader-event-primary')
  submit.type = 'submit'
  submit.disabled = true
  subject.addEventListener('input', () => { submit.disabled = !subject.value.trim() })
  form.append(label('Title', subject), dateChoices, dateField,
    choices('Interaction type', kinds, kind, value => {
      kind = value
      submit.textContent = kind === 'event' ? 'Create & attach' : 'Log ' + (kind === 'introduction' ? 'introduction' : kind)
    }), notes, submit)
  form.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    form.hidden = true
    browse.hidden = false
    showForm.setAttribute('aria-expanded', 'false')
    showForm.textContent = 'New event'
    title.textContent = 'Find an event'
    showForm.focus()
  })
  form.addEventListener('submit', event => {
    event.preventDefault()
    const date = timing === 'custom' ? new Date(dateInput.value).getTime() : timing === 'yesterday' ? yesterday.getTime() : null
    if (timing === 'custom' && !Number.isFinite(date)) return
    // Keep the timestamp stable across retries of the same draft.
    void save({ action: 'interaction', title: subject.value, date, body: body.value, bodyFormat: 'markdown', kind },
      kind === 'event' ? 'Event saved. You can attach it from another record.' : 'Interaction saved.')
  })

  const search = element('input', '', 'reader-event-search')
  search.type = 'search'
  search.placeholder = 'Search events or calendars…'
  search.setAttribute('aria-label', 'Search events')
  search.value = state.query ?? ''
  let searchTimer, generation = 0
  search.addEventListener('input', () => { state.query = search.value; limit = 10; renderResults(); clearTimeout(searchTimer); searchTimer = setTimeout(() => void load(true), 300) })
  const availableSources = entityType === 'company' ? ['Company matches', ...sources] : sources
  state.source ??= availableSources[0]
  const filters = choices('Event source', availableSources.map(source => [source, source]), state.source, value => {
    limit = 10
    state.source = value
    renderResults()
  })
  let limit = 10
  const more = action('Show more events', () => { if (matching().length > limit) { limit += 20; renderResults() } else void load(false, true) }, 'reader-event-refresh')
  results.addEventListener('scroll', () => { if (results.scrollTop + results.clientHeight >= results.scrollHeight - 60 && !state.loading) more.click() })
  const refresh = action('Refresh', () => { void load(true) }, 'reader-event-refresh')
  const footer = element('div', '', 'reader-event-header reader-event-footer')
  footer.append(feedback, refresh)
  const browse = element('div', '', 'reader-event-browse')
  browse.append(search, filters, results, more, footer)
  picker.append(header, form, browse)
  panel.append(picker)

  function matching() {
    const words = (state.query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean)
    return (state.events ?? []).filter(row => !state.attached.has(row.id) && (state.source === 'Company matches' ? words.length || row.matched : state.source === 'All events' || row.source === state.source) && (state.loadedQuery === (state.query ?? '').trim() || words.every(word => (row.title + ' ' + row.source + ' ' + (row.calendar ?? '')).toLowerCase().includes(word))))
  }
  function renderResults() {
    const words = (state.query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean)
    const companyScope = state.source === 'Company matches' && !words.length
    const visible = matching()
    results.replaceChildren()
    results.hidden = !visible.length
    more.hidden = visible.length <= limit && !state.nextCursor
    more.disabled = !!state.loading
    more.textContent = state.loading ? 'Loading events…' : visible.length > limit ? 'Show more events' : 'Load older events'
    for (const row of visible.slice(0, limit)) {
      const item = element('li', '', 'reader-event-result')
      const date = row.date === null ? null : new Date(row.date)
      const zone = row.allDay ? { timeZone: 'UTC' } : {}
      const tile = element('div', '', 'reader-event-date')
      tile.setAttribute('aria-hidden', 'true')
      tile.append(element('span', date?.toLocaleDateString(undefined, { month: 'short', ...zone }) ?? 'Date'),
        element('strong', date?.toLocaleDateString(undefined, { day: 'numeric', ...zone }) ?? '—'))
      const text = element('div', '', 'reader-event-text')
      const when = date?.toLocaleString(undefined, { dateStyle: 'medium', ...(row.allDay ? zone : { timeStyle: 'short' }) })
      const provenance = element('span', '', 'reader-event-provenance')
      const [symbol, brand] = providerMarks[row.source] ?? providerMarks.Saved
      const mark = element('span', symbol, 'reader-provider-mark reader-provider-' + brand)
      mark.setAttribute('aria-hidden', 'true')
      provenance.append(mark, element('span', row.source))
      provenance.append(element('span', when || 'Date unknown'))
      provenance.title = [when, row.calendar].filter(Boolean).join(' · ')
      text.append(element('strong', row.title), provenance)
      if (row.matched) text.append(element('small', row.matchReason || 'Contact email matched', 'reader-event-match'))
      const attach = action('Attach', () => void save({ action: 'link-event', eventId: row.id }, 'Event attached.'))
      attach.setAttribute('aria-label', 'Attach ' + row.title)
      item.append(tile, text, attach)
      results.append(item)
    }
    refresh.disabled = !!state.loading
    feedback.textContent = state.loading ? 'Checking connected calendars…' :
      state.error ? 'Calendar lookup failed. Refresh to try again.' :
      state.calendarStatus === 'partial' ? 'Some calendars could not load. Refresh to retry; loaded events remain available.' :
      state.calendarStatus === 'disconnected' ? 'Connect Google Calendar in Worldview to see more events.' :
      !visible.length ? (companyScope ? 'No events matched this company yet.' : words.length || state.source !== 'All events' ? 'No events match these filters.' : 'No events to suggest yet.') :
      ''
  }

  async function load(force = false, append = false) {
    if (append && (!state.nextCursor || state.loading)) return
    if (!force && !append && (state.loading || state.loaded)) { renderResults(); return }
    const version = ++generation, query = (state.query ?? '').trim(), cursor = append ? state.nextCursor : undefined
    state.error = false
    state.loading = true
    renderResults()
    try {
      if (!state.loaded && !query) {
        const local = await request({ action: 'event-suggestions' })
        if (version !== generation) return
        state.events = local.events
        renderResults()
      }
      const online = await request({ action: 'event-suggestions', online: true, query, ...(cursor ? { cursor } : {}) })
      if (version !== generation) return
      state.events = append ? [...new Map([...(state.events ?? []), ...online.events].map(row => [row.id, row])).values()] : online.events
      state.loadedQuery = query
      state.nextCursor = online.nextCursor
      state.calendarStatus = online.calendarStatus
      state.loaded = true
    } catch { if (version === generation) state.error = true }
    finally { if (version === generation) { state.loading = false; renderResults() } }
  }

  void load()
}
