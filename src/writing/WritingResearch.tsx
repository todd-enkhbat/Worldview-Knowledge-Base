import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowSquareOut, BookOpen, LinkSimple, MagnifyingGlass, Plus, X } from '@phosphor-icons/react'
import type { Editor } from '@tiptap/core'
import { initializeBookshelf, useBookshelf } from '../bookshelf/store.ts'
import { useKnowledge } from '../knowledge/index.ts'
import { createTopic, useReading } from '../reading/store.ts'
import { LocalTextIndex } from '../reading/search.ts'
import { resolveTopics, topicHref, topicMatches } from '../reading/topics.ts'
import type { WritingDocument, WritingDocumentPatch, WritingNode } from './types.ts'
import { useWriting } from './store.ts'
import { getStore, getWorldGeneration, isRepoReady } from '../data/repo.ts'
import { safeWritingLink, validateWritingContent } from './model.ts'

export function citedSources(node: WritingNode): Set<string> { const ids = new Set<string>(); const visit = (part: WritingNode) => { if (part.type === 'writingCitation' && typeof part.attrs?.sourceId === 'string') ids.add(part.attrs.sourceId); for (const child of part.content ?? []) visit(child) }; visit(node); return ids }
export function WritingResearch({ document, editor, update, onClose, disabled, requestedSource }: { requestedSource?: string | null; document: WritingDocument; editor: Editor | null; update: (patch: WritingDocumentPatch) => void; onClose: () => void; disabled: boolean }) {
  const latest = useRef(document), alive = useRef(true)
  latest.current = document
  useEffect(() => { alive.current = true; setBusy(false); return () => { alive.current = false } }, [])
  const corpus = useKnowledge(), reading = useReading(), writings = useWriting((state) => state.docs)
  const books = useBookshelf(state => state.books)
  useEffect(() => { void initializeBookshelf().catch(cause => { if (alive.current) setError(cause instanceof Error ? cause.message : String(cause)) }) }, [])
  const [limit, setLimit] = useState(40)
  const [tab, setTab] = useState<'highlights' | 'notes' | 'sources' | 'topics'>('highlights'), [query, setQuery] = useState(''), [topicName, setTopicName] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const sources = useMemo(() => {
    const titles = new Map(books.filter(book => !book.archivedAt && book.kind === 'article' && book.sourceVersionId).map(book => [book.sourceVersionId, book.title]))
    return new Map(corpus.sources.filter(source => !source.deleted && !source.excluded).map(source =>
      [source.id, { ...source, title: titles.get(source.currentVersionId) ?? source.title }]))
  }, [corpus.sources, books])
  const linked = reading.items.filter(item => item.researchDraftIds?.includes(document.id) && sources.has(item.sourceId))
  const [scope, setScope] = useState<string | null>(requestedSource ?? null)
  const requested = scope ?? (linked.length ? 'linked' : '')
  const filter = linked.some(item => item.sourceId === requested) ? requested : requested === 'linked' && linked.length ? 'linked' : ''
  const inScope = (sourceId: string) => !filter || (filter === 'linked' ? linked.some(item => item.sourceId === sourceId) : sourceId === filter)
  const versions = useMemo(() => new Map(corpus.versions.map((version) => [version.id, version])), [corpus.versions])
  const topics = useMemo(() => resolveTopics(corpus.sources, reading.topics, reading.items), [corpus.sources, reading.topics, reading.items])
  const quotes = useMemo(() => [...reading.highlights.map((entry) => ({ ...entry, page: undefined as number | undefined })), ...(reading.pdfHighlights ?? []).map((entry) => ({ ...entry, start: 0, end: entry.quote.length }))].filter((entry) => sources.has(entry.sourceId)), [reading.highlights, reading.pdfHighlights, sources])
  const notes = useMemo(() => reading.notes.filter((entry) => sources.has(entry.sourceId)), [reading.notes, sources])
  const index = useMemo(() => new LocalTextIndex().update([
    ...quotes.map((entry) => ({ id: `quote:${entry.id}`, text: `${entry.quote} ${entry.note} ${sources.get(entry.sourceId)?.title ?? ''}` })),
    ...notes.map((entry) => ({ id: `note:${entry.id}`, text: `${entry.text} ${sources.get(entry.sourceId)?.title ?? ''}` })),
    ...[...sources.values()].map((entry) => ({ id: `source:${entry.id}`, text: `${entry.title} ${entry.tags.join(' ')} ${versions.get(entry.currentVersionId)?.text ?? ''}` })),
    ...topics.map((entry) => ({ id: `topic:${entry.id}`, text: [entry.name, ...(entry.terms ?? [])].join(' ') })),
  ]), [quotes, notes, sources, versions, topics])
  const matches = useMemo(() => index.search(query), [index, query])
  const citations = useMemo(() => citedSources(document.content), [document.content])
  const backlinks = useMemo(() => writings.filter((entry) => entry.id !== document.id && !entry.archivedAt && document.sourceId && citedSources(entry.content).has(document.sourceId)), [writings, document])
  const canInsert = !disabled && !!editor && !editor.isDestroyed && editor.isEditable
  function insert(content: WritingNode | WritingNode[]) { if (!canInsert || !editor) return; try { const nodes = Array.isArray(content) ? content : [content]; validateWritingContent({ type: 'doc', content: nodes.map((node) => ['writingTopicLink', 'writingFootnote'].includes(node.type) ? { type: 'paragraph', content: [node] } : node) }); if (!editor.chain().focus().insertContent(content).run()) throw new Error('Place your cursor in the document before inserting this research.'); setNotice('Inserted into your draft.'); setError('') } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } }
  function cite(entry: { sourceId: string; versionId: string; quote: string; start: number; end: number; page?: number }) {
    const source = sources.get(entry.sourceId), version = versions.get(entry.versionId)
    if (!source || !version || version.sourceId !== source.id || !entry.page && version.text.slice(entry.start, entry.end) !== entry.quote) { setError('This quotation’s retained version is unavailable. Reopen the source before citing it.'); return }
    const value = version.metadata?.url
    insert({ type: 'writingCitation', attrs: { sourceId: source.id, versionId: version.id, sourceTitle: source.title, quote: entry.quote, start: entry.start, end: entry.end, ...(entry.page ? { page: entry.page } : {}), ...(typeof value === 'string' && safeWritingLink(value) ? { url: value } : {}) } })
  }
  const shown = tab === 'highlights' ? quotes.filter((entry) => inScope(entry.sourceId) && matches.has(`quote:${entry.id}`)) : tab === 'notes' ? notes.filter((entry) => inScope(entry.sourceId) && matches.has(`note:${entry.id}`)) : []
  const resultCount = tab === 'sources' ? [...sources.values()].filter((source) => inScope(source.id) && matches.has(`source:${source.id}`)).length : shown.length
  return <aside className="writing-design writing-research" aria-label="Research and topics"><header><h3><BookOpen size={17} />Your research</h3><button className="knowledge-icon-button" type="button" aria-label="Close research" onClick={onClose}><X size={18} /></button></header>{linked.length > 0 && <label className="writing-book-picker">Research for this draft
      <select aria-label="Research for this draft" value={filter} onChange={event => {setScope(event.target.value); setLimit(40)}}>
        <option value="">All research</option><option value="linked">Linked articles ({linked.length})</option>
        {linked.map(item => <option key={item.sourceId} value={item.sourceId}>{sources.get(item.sourceId)?.title}</option>)}
      </select>
    </label>}<label className="writing-research-search"><MagnifyingGlass size={15} /><span className="knowledge-sr-only">Search saved research</span><input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(40) }} placeholder="Find a passage or topic…" /></label><div className="writing-research-tabs" role="group" aria-label="Research type">{(['highlights', 'notes', 'sources', 'topics'] as const).map((value) => <button type="button" key={value} aria-pressed={tab === value} onClick={() => { setTab(value); setLimit(40) }}>{value[0].toUpperCase() + value.slice(1)}</button>)}</div>{error && <p className="knowledge-error" role="alert">{error}</p>}{notice && <p className="writing-research-notice" role="status">{notice}</p>}
    <label className="writing-book-picker">Bookshelf edition
      <select value={document.bookEditionId || ''} disabled={disabled} onChange={event => update({ bookEditionId: event.target.value || null })}>
        <option value="">Choose an edition…</option>
        {document.bookEditionId && !books.some(book => book.id === document.bookEditionId) && <option value={document.bookEditionId}>Linked edition unavailable</option>}
        {books.filter(book => !book.archivedAt || book.id === document.bookEditionId).map(book => <option value={book.id} key={book.id}>{[book.title, book.authors.join(', '), book.catalog?.editionLabel, book.year, book.isbn].filter(Boolean).join(' · ')}</option>)}
      </select>
    </label>
    {tab === 'highlights' && shown.slice(0, limit).map((raw) => { const entry = raw as typeof quotes[number]; return <article className="writing-research-card" key={entry.id}><a href={`#/library?source=${encodeURIComponent(entry.sourceId)}&version=${encodeURIComponent(entry.versionId)}&highlight=${encodeURIComponent(entry.id)}${entry.page ? `&page=${entry.page}` : ''}`}>{sources.get(entry.sourceId)?.title}<ArrowSquareOut size={12} /></a><blockquote>{entry.quote}</blockquote>{entry.note && <><p>{entry.note}</p><button type="button" className="knowledge-text-button" disabled={!canInsert} onClick={() => insert({ type: 'paragraph', content: [{ type: 'text', text: entry.note }] })}>Insert my comment</button></>}<button type="button" className="knowledge-text-button" disabled={!canInsert} onClick={() => cite(entry)}><Plus size={13} />Insert quotation{entry.page ? ` · page ${entry.page}` : ''}</button></article> })}
    {tab === 'notes' && shown.slice(0, limit).map((raw) => { const entry = raw as typeof notes[number]; return <article className="writing-research-card" key={entry.id}><a href={`#/library?source=${encodeURIComponent(entry.sourceId)}`}>{sources.get(entry.sourceId)?.title}<ArrowSquareOut size={12} /></a><p>{entry.text}</p><small>Your note</small><button className="knowledge-text-button" type="button" disabled={!canInsert} onClick={() => insert({ type: 'paragraph', content: [{ type: 'text', text: entry.text }] })}><Plus size={13} />Insert my note</button></article> })}
    {tab === 'sources' && [...sources.values()].filter((source) => inScope(source.id) && matches.has(`source:${source.id}`)).slice(0, limit).map((source) => { const version = versions.get(source.currentVersionId); return <article className="writing-research-card" key={source.id}><a href={`#/library?source=${encodeURIComponent(source.id)}`}>{source.title}<ArrowSquareOut size={12} /></a><p>{version?.text.slice(0, 250) || 'Retained source'}</p>{citations.has(source.id) && <small>Cited in this draft</small>}<button className="knowledge-text-button" type="button" disabled={!canInsert || !version?.text.trim()} onClick={() => { if (version) cite({ sourceId: source.id, versionId: version.id, quote: version.text.slice(0, 400), start: 0, end: Math.min(version.text.length, 400) }) }}><Plus size={13} />Quote opening</button><button type="button" className="knowledge-text-button" disabled={!canInsert} onClick={() => insert({ type: 'paragraph', content: [{ type: 'text', text: source.title, marks: [{ type: 'writingMaterialLink', attrs: { id: source.id, kind: 'source' } }] }] })}>Mention article</button></article> })}
    {tab === 'topics' && <><p>File this draft under a topic, or insert a link in your writing.</p>{topics.filter((topic) => matches.has(`topic:${topic.id}`)).map((topic) => <div className="writing-topic-row" key={topic.id}><label><input type="checkbox" disabled={disabled} checked={topicMatches(topic, document.topicIds)} onChange={(event) => update({ topicIds: event.target.checked ? [...new Set([...(latest.current.topicIds ?? []), topic.id])] : (document.topicIds ?? []).filter((id) => !topic.aliases.includes(id) && id !== topic.id) })} /><span>{topic.name}</span></label><a href={topicHref(topic.id)} aria-label={`Open topic ${topic.name}`}><ArrowSquareOut size={13} /></a><button type="button" className="knowledge-icon-button" disabled={!canInsert} aria-label={`Insert topic link ${topic.name}`} onClick={() => insert({ type: 'writingTopicLink', attrs: { topicId: topic.id, label: topic.name } })}><LinkSimple size={14} /></button></div>)}<form className="writing-topic-create" onSubmit={(event) => { event.preventDefault(); const store = getStore(), generation = getWorldGeneration(); const current = () => alive.current && isRepoReady() && getStore() === store && getWorldGeneration() === generation; setBusy(true); setError(''); void createTopic(topicName).then((topic) => { if (!current()) return; update({ topicIds: [...new Set([...(latest.current.topicIds ?? []), topic.id])] }); setTopicName('') }).catch((cause) => { if (current()) setError(cause instanceof Error ? cause.message : String(cause)) }).finally(() => { if (current()) setBusy(false) }) }}><label className="knowledge-sr-only" htmlFor="writing-new-topic">New writing topic</label><input id="writing-new-topic" value={topicName} maxLength={100} onChange={(event) => setTopicName(event.target.value)} placeholder="New topic…" /><button className="knowledge-icon-button" type="submit" disabled={disabled || busy || !topicName.trim()} aria-label="Create writing topic"><Plus size={16} /></button></form></>}
    {tab !== 'topics' && resultCount > limit && <button className="knowledge-button" type="button" onClick={() => setLimit((value) => value + 40)}>Show more · {resultCount - limit} remaining</button>}
    {(tab === 'highlights' || tab === 'notes') && !shown.length && <div className="writing-research-empty"><p>{query ? 'No matching research.' : tab === 'highlights' ? 'Highlight a passage in the reader, then find it here.' : 'Your comments on sources will appear here.'}</p><a href="#/library">Open your library <ArrowSquareOut size={12} /></a></div>}
    {!!backlinks.length && <section className="writing-research-backlinks"><h4>Writing that cites this document</h4>{backlinks.map((entry) => <a href={`#/write?doc=${encodeURIComponent(entry.id)}`} key={entry.id}>{entry.title}</a>)}</section>}
  </aside>
}
