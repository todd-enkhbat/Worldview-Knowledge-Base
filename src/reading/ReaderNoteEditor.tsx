import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { ArrowsInSimple, ArrowsOutSimple, DotsSix, DotsSixVertical } from '@phosphor-icons/react'
import type { Editor } from '@tiptap/core'
import { useBookshelf } from '../bookshelf/store.ts'
import { bookHref } from '../bookshelf/model.ts'
import type { ShelfBook } from '../bookshelf/types.ts'
import { DeskAction } from '../bookshelf/DeskActions.tsx'
import { crmRichContent } from '../crm/richText.ts'
import { libraryHref } from '../writing/materialHref.ts'
import { normalizedWritingJSON } from '../writing/extensions.ts'
import { RichEditor } from '../writing/RichEditor.tsx'
import { writingFromPlainText } from '../writing/model.ts'
import type { ConceptTerm } from '../writing/concepts.ts'
import type { WritingNode } from '../writing/types.ts'
import { linkSavedQuote, type QuoteSelection } from '../writing/quoteLink.ts'
import { QuoteCapture } from '../quotes/QuoteCapture.tsx'
import type { usePersonalLibrary } from './personalLibrary.ts'
import { folderHref } from './hierarchy.ts'
import { createTopic, useReading } from './store.ts'
import { topicHref } from './topics.ts'
import type { ReadingNote } from './types.ts'
import './readerNoteEditor.css'

export function noteDocument(note: ReadingNote): WritingNode {
  if (note.content) return note.content
  if (note.format !== 'markdown') return writingFromPlainText(note.text)
  const doc = normalizedWritingJSON(crmRichContent(note.text))
  function convert(node: WritingNode) {
    for (const mark of node.marks ?? []) {
      const href = mark.type === 'link' && libraryHref(String(mark.attrs?.href))
      if (href) {
        mark.type = 'writingMaterialLink'
        mark.attrs = { kind: 'reference', id: href }
      }
    }
    node.content?.forEach(convert)
  }
  convert(doc)
  return doc
}

function ResizeHandle({ axis }: { axis: 'width' | 'height' }) {
  const drag = useRef<{ start: number; size: number } | null>(null)
  const horizontal = axis === 'width'
  const key = 'worldview.reader.note.' + axis
  const min = horizontal ? 280 : 160
  const max = horizontal ? Math.max(min, window.innerWidth * .65) : Math.max(min, window.innerHeight * .8)
  const ref = useRef<HTMLDivElement>(null)
  const target = useCallback(() => horizontal
    ? ref.current?.closest<HTMLElement>('.reading-annotations')
    : ref.current?.closest('.reading-note-form')?.querySelector<HTMLElement>('.writing-editor-page'), [horizontal])
  const apply = useCallback((value: number) => {
    const size = Math.round(Math.max(min, Math.min(value, max)))
    ref.current?.closest<HTMLElement>('.reading-reader')?.style.setProperty('--note-' + axis, size + 'px')
    ref.current?.setAttribute('aria-valuenow', String(size))
    return size
  }, [axis, min, max])
  function remember(value: number) {
    const size = apply(value)
    try { localStorage.setItem(key, String(size)) } catch { /* Use the session size. */ }
  }
  useEffect(() => {
    let size = 0
    try { size = Number(localStorage.getItem(key)) } catch { /* Use the responsive default. */ }
    if (size) apply(size)
    else ref.current?.setAttribute('aria-valuenow', String(Math.round(target()?.getBoundingClientRect()[axis] ?? min)))
  }, [axis, key, apply, min, target])
  const coordinate = (event: PointerEvent) => horizontal ? -event.clientX : event.clientY
  const Icon = horizontal ? DotsSixVertical : DotsSix
  return <div ref={ref} className={'reader-resize-' + axis} role="separator" tabIndex={0}
    aria-label={'Resize note ' + axis} title={'Drag or use arrow keys to change ' + axis}
    aria-orientation={horizontal ? 'vertical' : 'horizontal'} aria-valuemin={min} aria-valuemax={Math.round(max)}
    onPointerDown={e => {
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { start: coordinate(e), size: (target()?.getBoundingClientRect()[axis] ?? min) }
    }}
    onPointerMove={e => { if (drag.current) apply(drag.current.size + coordinate(e) - drag.current.start) }}
    onPointerUp={e => { if (drag.current) remember(drag.current.size + coordinate(e) - drag.current.start); drag.current = null }}
    onPointerCancel={() => { drag.current = null }}
    onKeyDown={e => {
      const step = e.key === (horizontal ? 'ArrowLeft' : 'ArrowDown') ? 24 : e.key === (horizontal ? 'ArrowRight' : 'ArrowUp') ? -24 : 0
      if (step) { e.preventDefault(); remember((target()?.getBoundingClientRect()[axis] ?? min) + step) }
    }}><Icon size={18} aria-hidden/></div>
}

export function ReaderNoteEditor({ library, terms, source, article, value, onChange, disabled, submit, editing }: {
  library: ReturnType<typeof usePersonalLibrary>; terms: ConceptTerm[]
  source: { id:string; title:string }; article?: ShelfBook; value: WritingNode; onChange: (doc: WritingNode) => void
  disabled: boolean; submit: () => void; editing: boolean
}) {
  const { sources, writings } = library
  const { folders, topics, items } = useReading()
  const books = useBookshelf(state => state.books)
  const [expanded, setExpanded] = useState(false)
  const [desk, setDesk] = useState<{ kind:'word'|'ai'; text:string; sentence:string }>()
  const [quote, setQuote] = useState<QuoteSelection>()
  const editor = useRef<Editor | null>(null)
  const references = useMemo(() => {
    const hidden = new Set(items.filter(item => item.libraryVisible === false).map(item => item.sourceId))
    const visible = books.filter(book => !book.archivedAt && !hidden.has('book:' + book.id))
    const represented = new Set(visible.map(book => book.sourceId))
    return [
      ...sources.filter(s => s.id !== source.id && !represented.has(s.id)).map(s => ({label:s.title,kind:'Library',href:'#/library?source=' + encodeURIComponent(s.id)})),
      ...visible.filter(b => b.sourceId !== source.id).map(b => ({label:b.title,kind:b.kind,href:bookHref(b.id)})),
      ...writings.map(doc => ({label:doc.title || 'Untitled',kind:'Writing',href:'#/write?doc=' + encodeURIComponent(doc.id)})),
      ...folders.filter(f => !f.deletedAt).map(f => ({label:f.name,kind:'Folder',href:folderHref(f.id)})),
      ...topics.filter(t => !t.thinker).map(t => ({label:t.name,kind:'Topic',href:topicHref(t.id)})),
    ]
  }, [sources, writings, folders, topics, items, books, source.id])
  return <>
    <ResizeHandle axis="width"/>
    <div className="reader-note-heading"><strong>{editing ? 'Edit note' : 'Your thoughts on this source'}</strong>
      <button type="button" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? <ArrowsInSimple size={17}/> : <ArrowsOutSimple size={17}/>}{expanded ? 'Restore' : 'Expand'}
      </button>
    </div>
    <div className="reader-note-editor" id="reading-note" onKeyDown={e => {
      if (e.defaultPrevented) return
      if (e.key === 'Escape' && expanded) { e.preventDefault(); setExpanded(false) }
      if ((e.metaKey || e.ctrlKey) && (e.key === 'Enter' || e.key === 's')) { e.preventDefault(); submit() }
    }}>
      <RichEditor documentId={source.id} ariaLabel="Your thoughts on this source" variant="notebook"
        content={value} onChange={onChange} editable={!disabled} references={references} topics={terms}
        onReady={ready => {
          editor.current = ready
          if (editing) {
            ready.commands.focus('end', { scrollIntoView:false })
            const page = ready.view.dom.closest('.writing-editor-page')
            if (page) page.scrollTop = page.scrollHeight
            ready.view.dom.closest('.reading-note-form')?.scrollIntoView?.({block:'nearest'})
          }
        }}
        conceptActions={{ terms, resolve:createTopic, onQuote:setQuote, onDesk:(kind,text,sentence) => setDesk({kind,text,sentence}) }}/>
    </div>
    <ResizeHandle axis="height"/>
    {desk && <DeskAction {...desk} book={article ?? {title:source.title}} chapter="" close={() => setDesk(undefined)}/>}
    {quote && <QuoteCapture selection={quote.text} origin={{kind:'article',id:source.id,title:source.title}}
      initialSource={{sourceId:source.id,title:source.title,bookId:article?.id}}
      onSaved={(id,text) => { if (editor.current) linkSavedQuote(editor.current, quote, id, text) }} onClose={() => setQuote(undefined)}/>}
  </>
}
