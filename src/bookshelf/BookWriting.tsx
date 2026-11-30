import {clearBookNote, pendingBookNotes, rememberBookNote, type PendingBookNote} from './bookDraftRecovery.ts'
import {DeskAction,deskPref,putDeskPref} from './DeskActions.tsx'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowSquareOut, BookOpen, CaretDown, Check, CornersOut, DotsThree, Plus, Quotes } from '@phosphor-icons/react'
import type { Editor } from '@tiptap/core'
import { useKnowledge } from '../knowledge/index.ts'
import { createTopic, initializeReading, useReading } from '../reading/store.ts'
import { resolveTopics, topicHref } from '../reading/topics.ts'
import { QuoteCapture } from '../quotes/QuoteCapture.tsx'
import { RichEditor } from '../writing/RichEditor.tsx'
import { writingPassages, type ConceptTerm } from '../writing/concepts.ts'
import { selectWritingPassage } from '../writing/passageNavigation.ts'
import { linkSavedQuote, type QuoteSelection } from '../writing/quoteLink.ts'
import { bookChapters, changeBookChapter, type ChapterChange, createWritingDocument, initializeWriting, newWritingDraft, useWriting, plainTextFromWriting, writingPublicationValue } from '../writing/store.ts'
import type { WritingDocument, WritingNode } from '../writing/types.ts'
import { useWritingDraft } from '../writing/useWritingDraft.ts'
import { bookHref } from './model.ts'
import type { ShelfBook } from './types.ts'

const BookReadingPane = lazy(() => import('./BookReadingPane.tsx').then(module => ({ default: module.BookReadingPane })))

function titleFromWords(content: WritingNode) {
  return plainTextFromWriting(content).trim().split('\n')[0].slice(0, 80).trim()
}

function freshNote(book: ShelfBook,chapter=deskPref(book.id,'chapter','')) {
  return newWritingDraft({ title: '', format: 'note', bookEditionId: book.id, chapter })
}

interface NotebookProps {
  beforeClose?: React.RefObject<(() => Promise<void>) | null>
  book: ShelfBook
  hash: string
  disabled: boolean
  onCapture: () => void
}

export function BookWriting(props: NotebookProps) {
  const loaded = useWriting(state => state.loaded), error = useWriting(state => state.error)
  const [loadError, setLoadError] = useState('')
  useEffect(() => {
    let live = true
    void Promise.all([initializeWriting(), initializeReading()]).catch(cause => {
      if (live) setLoadError(cause instanceof Error ? cause.message : 'Could not open this notebook.')
    })
    return () => { live = false }
  }, [])
  if (loadError || !loaded && error) return <p role="alert">{loadError || error}</p>
  if (!loaded) return <p role="status">Opening your notebook…</p>
  return <NotebookSession {...props} />
}

function NotebookSession({ book, hash, disabled, onCapture, beforeClose }: NotebookProps) {
  const docs = useWriting(state => state.docs), reading = useReading(), sources = useKnowledge(state => state.sources)
  const versions = useKnowledge(state => state.versions)
  const linked = useMemo(() => docs.filter(doc => !doc.archivedAt && doc.bookEditionId === book.id).sort((a,b) => b.updatedAt - a.updatedAt), [docs, book.id])
  const [recovery,setRecovery] = useState(() => pendingBookNotes(book.id).filter(({note})=>!linked.some(doc=>doc.id===note.id && doc.title===note.title && JSON.stringify(doc.content)===JSON.stringify(note.content))))
  const [scratch, setScratch] = useState(() => freshNote(book))
  const [chosenId, setChosenId] = useState(() => {
    const preferred = deskPref(book.id, 'note', '')
    if (!preferred) return linked[0]?.id ?? scratch.id
    return linked.find(doc => doc.id === preferred)?.id ?? linked.find(doc => (doc.chapter ?? '') === (scratch.chapter ?? ''))?.id ?? scratch.id
  })
  const [listOpen, setListOpen] = useState(false), [read, setRead] = useState(false)
  const [chapter,setChapter]=useState(()=>deskPref(book.id,'chapter','')), [mode,setMode]=useState<'add'|'rename'|'delete'|null>(null),[name,setName]=useState('')
  const [expanded,setExpanded]=useState(false),[pane,setPane]=useState<'read'|'write'>('write'),[split,setSplit]=useState(()=>deskPref(book.id,'split',45))
  const fallbackFlush = useRef<(() => Promise<void>) | null>(null)
  const flushActive = beforeClose ?? fallbackFlush
  const [switching, setSwitching] = useState(false)
  const params = new URLSearchParams(hash.split('?')[1])
  const requested = params.get('note')
  const desiredId = requested || chosenId
  const current = linked.find(doc => doc.id === desiredId)
  const missing = !!requested && !current && requested !== scratch.id
  const active = current ?? (desiredId === scratch.id ? scratch : linked[0] ?? scratch)
  const terms = useMemo(() => resolveTopics(sources, reading.topics, reading.items).map(topic => ({ id: topic.id, label: topic.name, aliases: topic.terms })), [sources, reading.topics, reading.items])
  const source = sources.find(item => item.id === book.sourceId && !item.deleted && !item.excluded)
  const version = source && versions.find(item => item.sourceId === source.id && item.id === (book.sourceVersionId || source.currentVersionId) && item.text.trim())
  async function choose(note?: WritingDocument,nextChapter=chapter) {
    if (switching) return
    setSwitching(true)
    try {
      await flushActive.current?.()
      const next = note ?? freshNote(book,nextChapter)
      if (!note) setScratch(next)
      setChapter(next.chapter??'');putDeskPref(book.id,'chapter',next.chapter??'');putDeskPref(book.id,'note',next.id);
      setChosenId(next.id); setListOpen(false)
      const nextHash = bookHref(book.id, note?.id)
      if (location.hash !== nextHash) location.hash = nextHash
    } catch { /* The active editor displays the save error and keeps the wording. */ }
    finally { setSwitching(false) }
  }
  const shownChapter=active.chapter??''
  useEffect(()=>{putDeskPref(book.id,'note',active.id);putDeskPref(book.id,'chapter',shownChapter)},[book.id,active.id,shownChapter])
  const lists = useWriting(state => state.chapterLists)
  const chapters = bookChapters(lists?.find(row => row.bookId === book.id)?.names ?? [], docs, book.id)
  const [chapterError, setChapterError] = useState('')
  const chapterSelect = useRef<HTMLSelectElement>(null)
  async function change(action: ChapterChange) {
    if (disabled || switching) return
    setSwitching(true)
    setChapterError('')
    try {
      await flushActive.current?.()
      await changeBookChapter(book.id, action, shownChapter, name)
      if (action === 'add' || action === 'rename' || action === 'delete') {
        const nextChapter = action === 'delete' ? '' : name.trim()
        const saved = action !== 'add' && useWriting.getState().docs.find(doc => doc.id === active.id)
        const next = saved || freshNote(book, nextChapter)
        if (!saved) setScratch(next)
        setChapter(nextChapter)
        setChosenId(next.id)
        location.hash = bookHref(book.id, saved ? saved.id : undefined)
      }
      setMode(null)
      setName('')
      requestAnimationFrame(() => chapterSelect.current?.focus())
    } catch (cause) {
      setChapterError(cause instanceof Error ? cause.message : 'The chapter could not be saved.')
    } finally { setSwitching(false) }
  }
  return <section data-expanded={expanded} data-pane={pane} className="book-notebook book-linked-writing" aria-label="Reading notebook">
    {recovery.map(({key,note})=><div className="book-notebook-error" key={key}><strong>Unsaved draft · {note.chapter || 'Book notes'}</strong><p>{plainTextFromWriting(note.content).slice(0,180)}</p><button disabled={switching || disabled} onClick={async ()=>{
      setSwitching(true)
      try {
        await flushActive.current?.()
        const saved=await createWritingDocument({title:note.title || 'Recovered note',chapter:note.chapter,content:note.content,bookEditionId:book.id,format:'note'})
        localStorage.removeItem(key);setRecovery(items=>items.filter(item=>item.key!==key));setChosenId(saved.id);location.hash=bookHref(book.id,saved.id)
      } catch(e){setChapterError(e instanceof Error?e.message:String(e))} finally{setSwitching(false)}
    }}>Recover as a separate note</button></div>)}
    <div className="desk-chapter"><label>Chapter <select ref={chapterSelect} aria-label="Active chapter" value={shownChapter} disabled={switching} onChange={event => {
      setMode(null); setChapterError('')
      const value = event.target.value
      void choose(linked.find(doc => (doc.chapter ?? '') === value), value)
    }}><option value="">Book notes</option>{chapters.map(c => <option key={c}>{c}</option>)}</select></label>
      <button type="button" className="chapter-add" disabled={disabled || switching} onClick={() => {setMode('add'); setName(''); setChapterError('')}}><Plus size={15} />Add chapter</button>
      {shownChapter && <details className="chapter-options" key={shownChapter}><summary aria-label="Chapter options" title="Chapter options"><DotsThree size={18} weight="bold"/></summary><div>
        <button type="button" disabled={disabled || switching} onClick={() => {setMode('rename'); setName(shownChapter); setChapterError('')}}>Rename chapter</button>
        <button type="button" disabled={disabled || switching || chapters.indexOf(shownChapter) <= 0} onClick={() => void change('up')}>Move up</button>
        <button type="button" disabled={disabled || switching || chapters.indexOf(shownChapter) >= chapters.length - 1} onClick={() => void change('down')}>Move down</button>
        <button type="button" disabled={disabled || switching} onClick={() => {setMode('delete'); setChapterError('')}}>Delete chapter</button>
      </div></details>}
      <div className="book-notebook-actions">
        <button type="button" aria-label={expanded?'Exit expanded view':'Expand notebook'} title={expanded?'Exit expanded view':'Expand notebook'} aria-pressed={expanded} onClick={()=>setExpanded(!expanded)}><CornersOut size={17}/></button>
        {version && <button type="button" aria-pressed={read} onClick={() => {setRead(!read);setPane('read')}}><BookOpen size={15} />{read ? 'Hide text' : 'Read alongside'}</button>}
        <button type="button" disabled={disabled} aria-label="Capture a quote" title="Capture a quote" onClick={onCapture}><Quotes size={15} /><span>Capture a quote</span></button>
        <button type="button" className="notebook-new-note" disabled={disabled || switching} onClick={() => void choose()}><Plus size={15} />New note</button>
      </div>
      {mode && <form key={mode} className="chapter-edit" onSubmit={event => {event.preventDefault(); void change(mode)}}>
        {mode === 'delete' ? <p>Delete “{shownChapter}”? Its notes will move to Book notes.</p> : <label>Chapter name<input autoFocus maxLength={500} value={name} onChange={event => setName(event.target.value)} /></label>}
        <button type="submit" disabled={disabled || switching || (mode !== 'delete' && !name.trim())}>{mode === 'delete' ? 'Confirm deletion' : mode === 'rename' ? 'Save name' : 'Create chapter'}</button>
        <button type="button" disabled={switching} onClick={() => {setMode(null); setChapterError('')}}>Cancel</button>
      </form>}
      {chapterError && <p role="alert">{chapterError}</p>}
      {read&&version&&<><label className="desk-split">Text width <input type="range" min={25} max={70} value={split} onChange={e=>{setSplit(+e.target.value);putDeskPref(book.id,'split',+e.target.value)}}/></label><button className="desk-mobile-switch" onClick={()=>setPane(pane==='read'?'write':'read')}>{pane==='read'?'Write':'Read'}</button></>}
    </div>
    {missing && <p role="status">The linked note is unavailable in this edition.</p>}
    <div style={{'--desk-split':split+'%'} as React.CSSProperties} className={'book-notebook-spread' + (read && version ? ' is-reading' : '')}>
      {read && version && <Suspense fallback={<p role="status">Opening edition text…</p>}><BookReadingPane key={version.id} book={book} chapter={shownChapter} title={source.title} version={version} disabled={disabled} /></Suspense>}
      <NoteEditor key={active.id} document={active} saved={linked.some(doc => doc.id === active.id)} book={book} disabled={disabled || switching}
        chapters={chapters} terms={terms} hash={hash} flushActive={flushActive} onCopy={copy => { setChosenId(copy.id); location.hash = bookHref(book.id, copy.id) }} />
    </div>
    {linked.length > 0 && <div className="book-notebook-index">
      <button type="button" className="book-notebook-index-toggle" aria-expanded={listOpen} onClick={() => setListOpen(!listOpen)}>
        Notes in this {book.kind}<span>{linked.length}</span><CaretDown size={14} />
      </button>
      {listOpen && <ul>{linked.map(note => <li key={note.id}>
        <a href={bookHref(book.id, note.id)} aria-current={active.id === note.id ? 'page' : undefined}
          onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); void choose(note) }}>
          <strong>{note.title || titleFromWords(note.content) || 'Untitled note'}</strong>
          <time dateTime={new Date(note.updatedAt).toISOString()}>{new Date(note.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time>
        </a>
      </li>)}</ul>}
    </div>}
  </section>
}

interface NoteEditorProps {
  chapters:string[]
  document: WritingDocument
  saved: boolean
  book: ShelfBook
  disabled: boolean
  terms: ConceptTerm[]
  hash: string
  flushActive: React.RefObject<(() => Promise<void>) | null>
  onCopy: (copy: WritingDocument) => void
}

function NoteEditor({ document: note, chapters, saved, book, disabled, terms, hash, flushActive, onCopy }: NoteEditorProps) {
  const [session] = useState(()=>crypto.randomUUID())
  const committed = useRef((saved:WritingDocument)=>clearBookNote(book.id,session,saved))
  const { draft, update, status, error, flush } = useWritingDraft(note, !saved, committed.current)
  function checkpoint(value:PendingBookNote) {
    try {rememberBookNote(book.id,session,value)} catch {setNotice('Local recovery storage is full or unavailable. Keep this note open until it shows Saved locally.')}
  }
  const [editor, setEditor] = useState<Editor | null>(null), [quote, setQuote] = useState<QuoteSelection | null>(null)
  const [notice, setNotice] = useState(''), [copying, setCopying] = useState(false)
  const [desk,setDesk]=useState<{kind:'ai'|'word';text:string;sentence:string}|null>(null)
  const [editingTitle, setEditingTitle] = useState<string | null>(null)
  useEffect(() => { flushActive.current = flush; return () => { flushActive.current = null } }, [flush, flushActive])
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const params = new URLSearchParams(hash.split('?')[1])
    if (params.get('note') !== note.id) return
    if (selectWritingPassage(editor, params) === 'changed') setNotice('This passage has changed since it was linked.')
  }, [editor, hash, note.id])
  const linked = useMemo(() => {
    const ids = new Set(writingPassages(draft.content).map(passage => passage.topicId))
    return terms.filter(term => ids.has(term.id))
  }, [draft.content, terms])
  const inferredTitle = titleFromWords(draft.content)
  const autoTitle = !draft.title.trim() || draft.title === inferredTitle
  const displayedTitle = autoTitle ? '' : draft.title
  function write(content: WritingNode) {
    checkpoint({id:note.id,title:autoTitle ? titleFromWords(content) : draft.title,chapter:draft.chapter ?? '',content})
    update({ content, ...(autoTitle ? { title: titleFromWords(content) } : {}) })
  }
  async function openQuote(selected: QuoteSelection) {
    try { await flush(); if (editor && !editor.isDestroyed) setQuote(selected) } catch { /* Save error is visible below. */ }
  }
  async function copy() {
    setCopying(true)
    try {
      const copy = await createWritingDocument({ ...writingPublicationValue(draft), title: ((draft.title || 'Reading note') + ' (copy)').slice(0, 300) })
      if (editor && !editor.isDestroyed) onCopy(copy)
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Could not save the copy.') }
    finally { setCopying(false) }
  }
  const statusText = status === 'error' ? 'Save needs attention' : status === 'saved' ? saved ? 'Saved locally' : 'Saves as you write' : 'Saving…'
  const appearance=draft.appearance
  return <div className="book-notebook-sheet" style={{'--write-font':appearance.fontFamily==='serif'?'Georgia, serif':appearance.fontFamily==='mono'?'monospace':'"Alte Haas", sans-serif','--write-size':appearance.fontSize+'px','--write-leading':appearance.lineHeight,'--write-width':appearance.pageWidth+'px'} as React.CSSProperties}>
    <input className="book-notebook-title" aria-label="Note title" placeholder="Add a title…" value={editingTitle ?? displayedTitle} readOnly={disabled} maxLength={300}
      onFocus={() => setEditingTitle(displayedTitle)} onBlur={() => setEditingTitle(null)}
      onChange={event => { setEditingTitle(event.target.value); update({ title: event.target.value.trim() ? event.target.value : inferredTitle }) }} />
    <RichEditor variant="notebook" documentId={note.id} content={draft.content} editable={!disabled}
      topics={terms} conceptActions={{ terms, resolve: createTopic, onDesk:(kind,text,sentence)=>setDesk({kind,text,sentence}), onQuote: selection => void openQuote(selection) }}
      onInvalidContent={text=>checkpoint({id:note.id,title:draft.title,chapter:draft.chapter ?? '',content:{type:'doc',content:text.split('\n').filter(Boolean).map(text=>({type:'paragraph',content:[{type:'text',text}]}))}})}
      onChange={write} onReady={ready => {
        setEditor(ready)
        const pos=deskPref(book.id,'caret:'+note.id,0)
        if(pos>0&&!new URLSearchParams(hash.split('?')[1]).has('passage'))ready.commands.setTextSelection(Math.min(ready.state.doc.content.size,pos))
        ready.on('selectionUpdate',()=>putDeskPref(book.id,'caret:'+note.id,ready.state.selection.head))
        const active = globalThis.document.activeElement
        if (!disabled && !new URLSearchParams(hash.split('?')[1]).has('legacyNote') && !window.matchMedia?.('(pointer: coarse)').matches &&
          (active === globalThis.document.body || active?.getAttribute('aria-label') === 'Close book details' || active?.textContent === 'New note')) {
          ready.view.dom.focus({ preventScroll: true })
        }
      }} />
    {error && <div className="book-notebook-error" role="alert"><p>{error}</p><button type="button" disabled={disabled} onClick={() => void flush().catch(() => {})}>Retry save</button>
      <button type="button" disabled={disabled || copying} onClick={() => void copy()}>Save my edits as a copy</button></div>}
    {notice && <p role="status">{notice}</p>}
    {linked.length > 0 && <div className="book-notebook-concepts" aria-label="Concepts in this note">{linked.map(term => <a key={term.id} href={topicHref(term.id)}>{term.label}</a>)}</div>}
    {saved&&<details><summary>Move note to chapter</summary><form onSubmit={e=>{e.preventDefault();const value=String(new FormData(e.currentTarget).get('chapter')??'').trim();update({chapter:value});putDeskPref(book.id,'chapter',value)}}><input name="chapter" aria-label="Destination chapter" list="note-chapter-list" defaultValue={draft.chapter??''} maxLength={500}/><datalist id="note-chapter-list">{chapters.map(c=><option key={c}>{c}</option>)}</datalist><button disabled={disabled}>Move note</button></form></details>}
    <footer className="book-notebook-footer"><span role="status">{saved && status === 'saved' && <Check size={13} />}{statusText}</span>
      {saved && <a href={'#/write?doc=' + encodeURIComponent(note.id)}>Writing Studio <ArrowSquareOut size={13} /></a>}
    </footer>
    {desk && <DeskAction {...desk} book={book} chapter={draft.chapter??''} noteId={note.id} close={()=>setDesk(null)}/>}
    {quote && <QuoteCapture selection={quote.text} initialSource={{ bookId: book.id, locator:draft.chapter??'' }} origin={{ kind: 'writing', id: note.id, title: draft.title, authorship: 'unknown' }}
      onSaved={(id, text) => { const attached = editor && linkSavedQuote(editor, quote, id, text); setNotice(attached ? 'Quote saved and linked to your note.' : 'Quote saved to this edition.') }}
      onClose={() => setQuote(null)} />}
  </div>
}
