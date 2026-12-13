import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { ArrowDown, ArrowElbowDownLeft, ArrowUp, BookOpen, Books, Buildings, CheckSquare, FileText, FolderOpen, MapTrifold, MagnifyingGlass, PencilSimple, Planet, Plus, Stack, Sun, TreeStructure, UserCircle, Users, X } from '@phosphor-icons/react'
import { crmGet, personName, type CrmListResult } from '../crm/client.ts'
import type { CrmPerson, CrmCompany } from '../crm/types.ts'
import { useApp, useWorld } from '../app/store.ts'
import { subscribeRepo } from '../data/repo.ts'
import { useAuth } from '../data/auth.ts'
import { useKnowledge } from '../knowledge/index.ts'
import { useBookshelf } from '../bookshelf/store.ts'
import { bookHref } from '../bookshelf/model.ts'
import { useReading } from '../reading/store.ts'
import { resolveTopics, topicHref } from '../reading/topics.ts'
import { usePersonalLibrary } from '../reading/personalLibrary.ts'
import { isArtifactProjection } from '../knowledge/derived.ts'
import { parseAppRoute } from './routes.ts'
import { openWorkspaceRecord, useWorkspace, WORKSPACE_SECTIONS } from './state.ts'
import './commandMenu.css'

const COMMAND_EVENT = 'worldview:commands'
const CAPTURE_EVENT = 'worldview:capture'
const RECORD_LIMIT = 8
const QUERY_LIMIT = 96

/** Mount CommandMenu once in the workspace shell; the 3D world's palette stays independent. */
export function openCommandMenu(): void {
  window.dispatchEvent(new CustomEvent(COMMAND_EVENT))
}

type MenuRecord = {
  id: string
  kind: 'source' | 'node' | 'book' | 'writing' | 'concept'
  editionId?: string
  title: string
  detail: string
  titleKey: string
  searchKey: string
  updatedAt: number
}
type MenuEntry = {
  id: string
  title: string
  detail: string
  icon: typeof Sun
  href?: string
  record?: MenuRecord
  keywords?: string
}

const commands: MenuEntry[] = [
  { id: 'capture', title: 'Capture a thought', detail: 'Write something down', icon: Plus, keywords: 'new note idea create' },
  { id: 'today', title: 'Today', detail: 'Capture and recent records', icon: Sun, href: '#/today', keywords: 'home recent' },
  { id: 'todos', title: 'To-do', detail: 'Tasks and lists shared with your reader', icon: CheckSquare, href: '#/todos', keywords: 'tasks checklist todo to-do lists reminders' },
  { id: 'write', title: 'Writing studio', detail: 'Documents, formatting and your own design', icon: PencilSimple, href: '#/write', keywords: 'write editor essay newsletter journal poem rich text' },
  { id: 'search', title: 'Search & ask', detail: 'Find words and passages', icon: MagnifyingGlass, href: '#/search', keywords: 'find evidence question' },
  { id: 'library', title: 'Library', detail: 'Read your original sources', icon: BookOpen, href: '#/library', keywords: 'records notes documents files' },
  { id: 'maps', title: 'Maps', detail: 'Search saved places, photos, people and venues', icon: MapTrifold, href: '#/maps', keywords: 'atlas geography trips visits google apple luma partiful calendar' },
  { id: 'profiles', title: 'Profiles', detail: 'Browse people, authors, thinkers and concepts', icon: Users, href: '#/profiles', keywords: 'name files portraits philosophers era alive network directory' },
  { id: 'people', title: 'People', detail: 'Contacts, groups, follow-ups and your network', icon: Users, href: '#/people', keywords: 'folk crm contacts calendar comments network relationships' },
  { id: 'graph', title: 'Knowledge graph', detail: 'Connect sources, ideas and topics', icon: TreeStructure, href: '#/graph', keywords: 'network connections links topics map' },
  { id: 'topics', title: 'Projects & topics', detail: 'Follow a subject or investigation', icon: FolderOpen, href: '#/topics', keywords: 'subjects investigations' },
  { id: 'knowledge', title: 'Knowledge pages', detail: 'Your connected understanding', icon: FileText, href: '#/knowledge', keywords: 'wiki pages' },
  { id: 'review', title: 'Review', detail: 'Inspect suggested connections', icon: CheckSquare, href: '#/review', keywords: 'proposals suggestions' },
  { id: 'sources', title: 'Sources & activity', detail: 'Imports, capture, and connections', icon: Stack, href: '#/sources', keywords: 'import telegram voice qmd integrations settings' },
  { id: 'quotes', title: 'Quotes', detail: 'Find a quotation and its source', icon: Books, href: '#/quotes', keywords: 'quotation excerpt citation source edition passage' },
  { id: 'bookshelf', title: 'Bookshelf', detail: 'Books, articles, ratings and reading lists', icon: Books, href: '#/bookshelf', keywords: 'books shelves want buy unread read reading recommendation author ranking' },
  { id: 'explore', title: 'Explore in 3D', detail: 'Open your spatial world', icon: Planet, href: '#/explore', keywords: 'world map spatial' },
]

const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().trim().replace(/\s+/g, ' ')
const workspaceActive = () => (WORKSPACE_SECTIONS as readonly string[]).includes(parseAppRoute(location.hash, import.meta.env.DEV))

function scoreMetadata(title: string, searchable: string, query: string, terms: string[]): number {
  if (!terms.every((term) => searchable.includes(term))) return -1
  if (title === query) return 1000
  if (title.startsWith(query)) return 800
  if (title.includes(query)) return 600
  return terms.every((term) => title.includes(term)) ? 400 : 200
}

function recordHref(record: MenuRecord): string {
  if (record.kind === 'concept') return topicHref(record.id)
  if (record.kind === 'book') return bookHref(record.id)
  if (record.kind === 'writing' && record.editionId) return bookHref(record.editionId, record.id)
  if (record.kind === 'writing') return '#/write?doc=' + encodeURIComponent(record.id)
  return `#/library?${record.kind === 'source' ? 'source' : 'record'}=${encodeURIComponent(record.id)}`
}

/** Search only metadata; do not scan source text or call a retrieval/model endpoint. */
function matchingRecords(records: readonly MenuRecord[], query: string): MenuRecord[] {
  const terms = query.split(' ').filter(Boolean)
  const best: { record: MenuRecord; score: number }[] = []
  for (const record of records) {
    let score = query ? scoreMetadata(record.titleKey, record.searchKey, query, terms) : 0
    if (score < 0) continue
    // The concept page also opens its synthesis note. Prefer it when both share a title.
    if (query && record.kind === 'concept' && record.titleKey === query) score++
    let at = best.findIndex((entry) => score > entry.score || score === entry.score && record.updatedAt > entry.record.updatedAt)
    if (at < 0) at = best.length
    if (at >= RECORD_LIMIT) continue
    best.splice(at, 0, { record, score })
    if (best.length > RECORD_LIMIT) best.pop()
  }
  return best.map((entry) => entry.record)
}

function anotherModalOpen(): boolean {
  const state = useApp.getState()
  const { settings, trash, picker, omnibox, palette } = state.panels
  return settings || trash || picker || omnibox || palette || state.editor.open || document.querySelector('dialog[open]:not([aria-modal="false"]), [role="dialog"][aria-modal="true"]') !== null
}

export function CommandMenu() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const {nodes, sources, writings} = usePersonalLibrary()
  const books = useBookshelf(s => s.books), filing = useReading(s => s.items)
  const readingTopics = useReading(s => s.topics)
  const account = useAuth((state) => state.user?.id)
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const invoker = useRef<HTMLElement | null>(null)
  const restoreFocus = useRef(true)
  const afterClose = useRef<(() => void) | null>(null)
  const backdropDown = useRef(false)
  const id = useId()
  const titleId = `${id}-title`
  const listId = `${id}-results`
  const hintId = `${id}-hint`
  const keyboardHintId = `${id}-keyboard-hint`

  const close = useCallback((restore = true) => {
    restoreFocus.current = restore
    setOpen(false)
  }, [])

  useEffect(() => {
    function show() {
      if (!workspaceActive() || anotherModalOpen()) return
      invoker.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      restoreFocus.current = true
      setQuery('')
      setCrmHits(null)
      setActiveId(null)
      setOpen(true)
    }
    function key(event: KeyboardEvent) {
      if (event.isComposing || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' || !workspaceActive()) return
      if (!open && (anotherModalOpen() || event.target instanceof Element && !!event.target.closest('.crm-rich-editor, [contenteditable="true"]'))) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      if (open) close()
      else show()
    }
    const routeChanged = () => close(false)
    window.addEventListener('keydown', key, true)
    window.addEventListener(COMMAND_EVENT, show)
    window.addEventListener('hashchange', routeChanged)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener(COMMAND_EVENT, show)
      window.removeEventListener('hashchange', routeChanged)
    }
  }, [open, close])

  useEffect(() => { close(false) }, [account, close])
  useEffect(() => subscribeRepo(change => {
    if (change.type === 'import' || change.type === 'wipe') close(false)
  }), [close])

  useEffect(() => {
    if (!open) return
    const element = dialog.current!
    // Native modality keeps the underlying app inert and escapes clipping ancestors.
    element.showModal()
    input.current?.focus({ preventScroll: true })
    return () => {
      element.close()
      if (restoreFocus.current && invoker.current?.isConnected) invoker.current.focus({ preventScroll: true })
      const intent = afterClose.current
      afterClose.current = null
      intent?.()
    }
  }, [open])

  const records = useMemo(() => {
    if (!open) return []
    const indexed: MenuRecord[] = []
    const sourceNodes = new Set(sources.map((source) => source.nodeId))
    const hidden = new Set(filing.filter(item => item.libraryVisible === false).map(item => item.sourceId))
    const visibleBooks = books.filter(book => !book.archivedAt && !hidden.has('book:' + book.id))
    const editions = new Map(visibleBooks.map(book => [book.id, book]))
    const topicDates = new Map(readingTopics.map(topic => [topic.id, topic.updatedAt ?? topic.createdAt]))
    for (const topic of resolveTopics([], readingTopics)) {
      indexed.push({
        id: topic.id, kind: 'concept', title: topic.name, detail: 'Concept · notes and quotes',
        titleKey: fold(topic.name), searchKey: fold([topic.name, ...(topic.terms ?? []), 'concept'].join(' ')),
        updatedAt: topicDates.get(topic.id) ?? 0,
      })
    }
    const displayedSources = new Set([...writings.map(doc => doc.sourceId), ...visibleBooks.map(book => book.sourceId)])
    for (const book of visibleBooks) {
      const title = book.title, detail = [book.kind === 'book' ? 'Book' : 'Article', ...book.authors].join(' · ')
      indexed.push({ id:book.id, kind:'book', title, detail, titleKey:fold(title), searchKey:fold([title,detail,book.isbn].join(' ')), updatedAt:book.updatedAt })
    }
    for (const doc of writings) {
      const edition = doc.bookEditionId ? editions.get(doc.bookEditionId) : undefined
      const title = doc.title || 'Untitled writing', detail = edition ? 'Reading note · ' + edition.title : 'Writing studio · ' + doc.format
      indexed.push({ id:doc.id, kind:'writing', editionId:edition?.id, title, detail, titleKey:fold(title), searchKey:fold(title + ' ' + detail), updatedAt:doc.updatedAt })
    }
    for (const source of sources) {
      if (source.excluded || source.deleted || displayedSources.has(source.id)) continue
      const title = source.title || 'Untitled source'
      const detail = [source.kind, ...source.tags.slice(0, 2)].join(' · ')
      indexed.push({ id: source.id, kind: 'source', title, detail, titleKey: fold(title.slice(0, 256)), searchKey: fold(`${title.slice(0, 256)} ${source.kind} ${source.tags.join(' ').slice(0, 512)}`), updatedAt: source.updatedAt })
    }
    for (const node of nodes.values()) {
      if (sourceNodes.has(node.id) || node.deletedAt !== null || node.corpusExcluded || isArtifactProjection(node)) continue
      const title = node.title || 'Untitled record'
      const detail = [node.archetype, ...node.tags.slice(0, 2)].join(' · ')
      indexed.push({ id: node.id, kind: 'node', title, detail, titleKey: fold(title.slice(0, 256)), searchKey: fold(`${title.slice(0, 256)} ${node.archetype} ${node.tags.join(' ').slice(0, 512)}`), updatedAt: node.updatedAt })
    }
    return indexed
  }, [nodes, sources, open, writings, books, filing, readingTopics])

  const normalizedQuery = fold(query)
  const navigation = useMemo(() => {
    if (!normalizedQuery) return commands
    const terms = normalizedQuery.split(' ')
    return commands.map((command) => ({ command, score: scoreMetadata(fold(command.title), fold(`${command.title} ${command.detail} ${command.keywords ?? ''}`), normalizedQuery, terms) })).filter((entry) => entry.score >= 0).sort((a, b) => b.score - a.score).map((entry) => entry.command)
  }, [normalizedQuery])
  const recordEntries = useMemo(() => matchingRecords(records, normalizedQuery).map((record): MenuEntry => ({ id: `${record.kind}:${record.id}`, title: record.title, detail: record.detail, icon: record.kind === 'concept' ? TreeStructure : record.kind === 'book' ? BookOpen : FileText, href: recordHref(record), record })), [records, normalizedQuery])
  const [crmHits, setCrmHits] = useState<{ term: string; account: typeof account; rows: MenuEntry[]; failed: boolean } | null>(null)
  useEffect(() => {
    if (!open || !query.trim()) return
    const controller = new AbortController()
    const params = new URLSearchParams({ q: query.trim(), limit: '5' })
    const options = { signal: controller.signal }
    const timer = setTimeout(async () => {
      const [people, companies] = await Promise.allSettled([
        crmGet<CrmListResult<CrmPerson>>('people?' + params, options),
        crmGet<CrmListResult<CrmCompany>>('companies?' + params, options),
      ])
      if (controller.signal.aborted) return
      const rows: MenuEntry[] = []
      if (companies.status === 'fulfilled') {
        for (const company of companies.value.rows) rows.push({
          id: 'company:' + company.id,
          title: company.name,
          detail: company.domain ? `Company · ${company.domain}` : 'Company',
          icon: Buildings,
          href: '#/people?tab=companies&company=' + encodeURIComponent(company.id),
        })
      }
      if (people.status === 'fulfilled') {
        for (const person of people.value.rows.filter(p => !p.mergedIntoId)) rows.push({
          id: 'person:' + person.id,
          title: personName(person),
          detail: person.jobTitle ? `Contact · ${person.jobTitle}` : 'Contact',
          icon: UserCircle,
          href: '#/people?person=' + encodeURIComponent(person.id),
        })
      }
      setCrmHits({ term: query, account, rows, failed: people.status === 'rejected' || companies.status === 'rejected' })
    }, 160)
    return () => { clearTimeout(timer); controller.abort() }
  }, [open, query, account])
  const currentHits = open && crmHits?.term === query && crmHits.account === account ? crmHits : null
  const crmEntries = currentHits?.rows ?? []
  const searchingCrm = Boolean(query.trim() && !currentHits)
  const entries = [...navigation, ...recordEntries, ...crmEntries]
  const activeIndex = Math.max(0, entries.findIndex((entry) => entry.id === activeId))
  const selected = entries[activeIndex]
  const optionId = (entry: MenuEntry) => `${id}-option-${entry.id}`

  useEffect(() => {
    if (open && selected) document.getElementById(`${id}-option-${selected.id}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [id, open, selected])

  function run(entry: MenuEntry) {
    if (entry.record) {
      // Selection rechecks current policy even if a key arrived before a store rerender.
      const record = entry.record
      if (record.kind === 'book' || record.kind === 'writing' || record.kind === 'concept') {
        if (!records.some(item => item.kind === record.kind && item.id === record.id)) return
        close(false)
        location.hash = recordHref(record)
      } else if (record.kind === 'source') {
        const source = useKnowledge.getState().sources.find((item) => item.id === record.id)
        if (!source || source.excluded || source.deleted) return
        close(false)
        useWorkspace.setState({ selectedSourceId: source.id, selectedRecordId: source.nodeId ?? null, selectedPassageId: null })
        location.hash = recordHref(record)
      } else {
        const node = useWorld.getState().nodes.get(record.id)
        if (!node || node.deletedAt !== null || node.corpusExcluded || isArtifactProjection(node) || useKnowledge.getState().sources.some((source) => source.nodeId === node.id && (source.excluded || source.deleted))) return
        close(false)
        openWorkspaceRecord(record.id)
      }
      return
    }
    if (entry.id === 'capture') afterClose.current = () => window.dispatchEvent(new CustomEvent(CAPTURE_EVENT))
    close(false)
    if (entry.href) location.hash = entry.href
  }

  function keyboard(event: ReactKeyboardEvent<HTMLDialogElement>) {
    // Keep IME composition and text editing keys in the input's native editing model.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'n') {
      event.preventDefault()
      event.stopPropagation()
      run(commands[0])
      return
    }
    if (event.key === 'Tab') {
      const tabbable = [...dialog.current!.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"])')].filter((element) => !element.hasAttribute('disabled'))
      const first = tabbable[0], last = tabbable.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      return
    }
    if (event.target !== input.current) return
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && entries.length) {
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      setActiveId(entries[(activeIndex + direction + entries.length) % entries.length].id)
    } else if (event.key === 'Enter' && selected) {
      event.preventDefault()
      run(selected)
    }
  }

  function option(entry: MenuEntry) {
    const Icon = entry.icon
    const props = {
      id: optionId(entry), role: 'option', 'aria-selected': selected?.id === entry.id, tabIndex: -1,
      className: 'workspace-command-option',
      onPointerMove: () => setActiveId(entry.id),
      onMouseDown: (event: ReactMouseEvent) => { if (!event.metaKey && !event.ctrlKey && event.button === 0) event.preventDefault() },
    } as const
    const content = <><Icon size={19} aria-hidden="true" /><span className="workspace-command-option-text"><strong>{entry.title}</strong><small>{entry.detail}</small></span><ArrowElbowDownLeft className="workspace-command-return" size={16} aria-hidden="true" /></>
    return entry.href
      ? <a key={entry.id} {...props} href={entry.href} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); run(entry) }}>{content}</a>
      : <button key={entry.id} {...props} type="button" onClick={() => run(entry)}>{content}</button>
  }

  if (!open) return null
  return <dialog ref={dialog} className="workspace-command-menu" aria-modal="true" aria-labelledby={titleId} aria-describedby={`${hintId} ${keyboardHintId}`}
    onCancel={(event) => { event.preventDefault(); close() }} onClose={() => close()} onKeyDown={keyboard}
    onPointerDown={(event) => { backdropDown.current = event.target === event.currentTarget }}
    onClick={(event) => { if (backdropDown.current && event.target === event.currentTarget) close(); backdropDown.current = false }}>
    <div className="workspace-command-surface">
      <h2 id={titleId} className="workspace-command-sr-only">Go anywhere in Worldview</h2>
      <p id={keyboardHintId} className="workspace-command-sr-only">Use the up and down arrow keys to choose a result, Enter to open, and Escape to close.</p>
      <div className="workspace-command-search"><MagnifyingGlass size={22} aria-hidden="true" /><input ref={input} role="combobox" aria-label="Search commands and records" aria-expanded="true" aria-autocomplete="list" aria-controls={listId} aria-activedescendant={selected ? optionId(selected) : undefined} aria-describedby={hintId} placeholder="Search records or jump to…" name="workspace-command" autoComplete="off" spellCheck={false} maxLength={QUERY_LIMIT} value={query} onChange={(event) => { setQuery(event.target.value.slice(0, QUERY_LIMIT)); setActiveId(null) }} />{query && <button type="button" className="workspace-command-icon" aria-label="Clear command search" onClick={() => { setQuery(''); setActiveId(null); input.current?.focus() }}><X size={17} aria-hidden="true" /></button>}<button type="button" className="workspace-command-close" aria-label="Close command menu" onClick={() => close()}><span>Esc</span><X size={18} aria-hidden="true" /></button></div>
      <div id={listId} className="workspace-command-results" role="listbox" aria-label="Commands and records">
        {navigation.length > 0 && <div role="group" aria-label="Workspace"><div className="workspace-command-group" aria-hidden="true">Workspace</div>{navigation.map(option)}</div>}
        {recordEntries.length > 0 && <div role="group" aria-label={normalizedQuery ? 'Matching records' : 'Recently updated'}><div className="workspace-command-group" aria-hidden="true">{normalizedQuery ? 'Matching records' : 'Recently updated'}</div>{recordEntries.map(option)}</div>}
        {crmEntries.length>0 && <div role="group" aria-label="People and companies"><div className="workspace-command-group" aria-hidden="true">People and companies</div>{crmEntries.map(option)}</div>}
      </div>
      {!searchingCrm && entries.length === 0 && <div className="workspace-command-empty"><FileText size={25} aria-hidden="true" /><strong>No matching commands or records</strong><p>Try another search for “{query}”.</p><button type="button" onClick={() => { setQuery(''); setActiveId(null); input.current?.focus() }}>Clear search</button></div>}
      {searchingCrm && !entries.length && <p className="workspace-command-start">Searching people and companies…</p>}
      {currentHits?.failed && <p className="workspace-command-start">Some CRM results are unavailable.</p>}
      {!normalizedQuery && !recordEntries.length && <p className="workspace-command-start">Your saved thoughts and sources will appear here.</p>}
      <span className="workspace-command-sr-only" role="status" aria-live="polite">{searchingCrm ? 'Searching people and companies.' : entries.length ? `${navigation.length} commands and ${recordEntries.length + crmEntries.length}${recordEntries.length === RECORD_LIMIT ? ' top' : ''} records available.` : 'No matches.'}</span>
      <footer className="workspace-command-footer"><span className="workspace-command-key-help" aria-hidden="true"><kbd><ArrowUp size={12} /><ArrowDown size={12} /></kbd> move <kbd><ArrowElbowDownLeft size={12} /></kbd> open</span><span id={hintId}>Titles and tags · on this device</span></footer>
    </div>
  </dialog>
}
