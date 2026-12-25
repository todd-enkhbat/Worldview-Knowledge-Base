import { createPortal } from 'react-dom'
import { bookNoteKey, canResumeBookNote, clearBookNote, pendingBookNotes, rememberBookNote, rememberUnreadableBookNote } from './bookDraftRecovery.ts'
import {DeskAction,deskPref,putDeskPref} from './DeskActions.tsx'
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowSquareOut, BookOpen, CaretDown, Check, CornersOut, DotsThree, FloppyDisk, Plus, Quotes, X, Books } from '@phosphor-icons/react'
import type { Editor } from '@tiptap/core'
import { useKnowledge } from '../knowledge/index.ts'
import { createTopic, initializeReading, useReading } from '../reading/store.ts'
import { resolveTopics, topicHref } from '../reading/topics.ts'
import { QuoteCapture } from '../quotes/QuoteCapture.tsx'
import { RichEditor } from '../writing/RichEditor.tsx'
import { writingPassages, writingReferenceStructure, type ConceptTerm } from '../writing/concepts.ts'
import { selectWritingPassage } from '../writing/passageNavigation.ts'
import { linkSavedQuote, type QuoteSelection } from '../writing/quoteLink.ts'
import { bookChapters, changeBookChapter, type ChapterChange, createWritingDocument, initializeWriting, newWritingDraft, useWriting, plainTextFromWriting, writingPublicationValue } from '../writing/store.ts'
import type { WritingDocument, WritingNode } from '../writing/types.ts'
import { useWritingDraft } from '../writing/useWritingDraft.ts'
import { defaultWritingAppearance } from '../writing/model.ts'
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
  const params = new URLSearchParams(hash.split('?')[1])
  const requested = params.get('note')
  const [initial] = useState(() => {
    const entries = pendingBookNotes(book.id, docs)
    const preferred = requested || deskPref(book.id, 'note', '')
    const resume = entries.find(entry => (!preferred || preferred === entry.note.id) &&
      canResumeBookNote(entry, docs.find(doc => doc.id === entry.note.id), book.id))
    return { resume, entries: entries.filter(entry => entry !== resume) }
  })
  const [recovery, setRecovery] = useState(initial.entries)
  const [resume, setResume] = useState(initial.resume)
  const [scratch, setScratch] = useState(() => initial.resume?.journal?.draft ?? freshNote(book))
  const [chosenId, setChosenId] = useState(() => {
    if (initial.resume) return initial.resume.note.id
    const preferred = deskPref(book.id, 'note', '')
    if (!preferred) return linked[0]?.id ?? scratch.id
    return linked.find(doc => doc.id === preferred)?.id ?? linked.find(doc => (doc.chapter ?? '') === (scratch.chapter ?? ''))?.id ?? scratch.id
  })
  const [listOpen, setListOpen] = useState(false), [read, setRead] = useState(false)
  const [chapter,setChapter]=useState(()=>deskPref(book.id,'chapter','')), [mode,setMode]=useState<'add'|'rename'|'delete'|null>(null),[name,setName]=useState('')
  const [expanded,setExpanded]=useState(false),[pane,setPane]=useState<'read'|'write'>('write'),[split,setSplit]=useState(()=>deskPref(book.id,'split',45))
  const [saveTarget, setSaveTarget] = useState<HTMLDivElement | null>(null)
  const fallbackFlush = useRef<(() => Promise<void>) | null>(null)
  const flushActive = beforeClose ?? fallbackFlush
  const [switching, setSwitching] = useState(false)
  const desiredId = requested || chosenId
  const current = linked.find(doc => doc.id === desiredId)
  const missing = !!requested && !current && requested !== scratch.id
  const active = current ?? (desiredId === scratch.id ? scratch : linked[0] ?? scratch)
  const terms = useMemo(() => resolveTopics(sources, reading.topics, reading.items).map(topic => ({ id: topic.id, label: topic.name, aliases: topic.terms })), [sources, reading.topics, reading.items])
  const source = sources.find(item => item.id === book.sourceId && !item.deleted && !item.excluded)
  const version = source && versions.find(item => item.sourceId === source.id && item.id === (book.sourceVersionId || source.currentVersionId) && item.text.trim())
  const focusWriting = useRef<string | null>(null)
  async function choose(note?: WritingDocument,nextChapter=chapter) {
    if (switching) return
    setSwitching(true)
    try {
      await flushActive.current?.()
      setResume(undefined)
      const next = note ?? freshNote(book,nextChapter)
      if (!note) {
        setScratch(next)
        setPane('write')
        focusWriting.current = next.id
      }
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
  const restoreChapterFocus = useRef(false)
  useLayoutEffect(() => {
    if (restoreChapterFocus.current && !mode && !switching && chapterSelect.current) {
      restoreChapterFocus.current = false
      chapterSelect.current.focus()
    }
  }, [mode, switching])
  function cancelChapter() {
    setMode(null)
    setChapterError('')
    restoreChapterFocus.current = true
  }
  async function change(action: ChapterChange) {
    if (disabled || switching) return
    setSwitching(true)
    setChapterError('')
    try {
      await flushActive.current?.()
      await changeBookChapter(book.id, action, shownChapter, name)
      setResume(undefined)
      if (action === 'add' || action === 'rename' || action === 'delete') {
        const nextChapter = action === 'delete' ? '' : name.trim()
        const saved = action !== 'add' && useWriting.getState().docs.find(doc => doc.id === active.id)
        const next = saved || freshNote(book, nextChapter)
        if (!saved) setScratch(next)
        if (action === 'add') {
          focusWriting.current = next.id
          setPane('write')
        }
        setChapter(nextChapter)
        setChosenId(next.id)
        location.hash = bookHref(book.id, saved ? saved.id : undefined)
      }
      setMode(null)
      setName('')
      if (action !== 'add') restoreChapterFocus.current = true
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
    <div className="desk-chapter">
      {mode ? <form key={mode} className="chapter-edit" onSubmit={event => { event.preventDefault(); void change(mode) }}
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          if (!switching) cancelChapter()
        }}>
        {mode === 'delete' ? <p>Delete “{shownChapter}”? Its notes will move to Book notes.</p> :
          <input aria-label="Chapter name" placeholder="Chapter name" autoFocus autoComplete="off" disabled={switching}
            maxLength={500} value={name} onChange={event => setName(event.target.value)} />}
        <button type="submit" disabled={disabled || switching || (mode !== 'delete' && !name.trim())}
          aria-label={mode === 'delete' ? 'Confirm deletion' : mode === 'rename' ? 'Save name' : 'Create chapter'}>
          {mode === 'delete' ? 'Confirm deletion' : <Check size={17} aria-hidden />}</button>
        <button type="button" aria-label="Cancel" title="Cancel" disabled={switching} onClick={cancelChapter}><X size={16} aria-hidden /></button>
      </form> : <div className="notebook-chapter-controls"><label><Books size={17} aria-hidden /><select ref={chapterSelect} aria-label="Active chapter" value={shownChapter} disabled={switching} onChange={event => {
      setMode(null); setChapterError('')
      const value = event.target.value
      void choose(linked.find(doc => (doc.chapter ?? '') === value), value)
    }}><option value="">Book notes</option>{chapters.map(c => <option key={c}>{c}</option>)}</select><CaretDown size={12} aria-hidden /></label>
      <button type="button" className="chapter-add" aria-label="Add chapter" title="Add chapter" disabled={disabled || switching} onClick={() => {setMode('add'); setName(''); setChapterError('')}}><Plus size={16} aria-hidden /></button>
      {shownChapter && <details className="chapter-options" key={shownChapter}
        onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false }}
        onKeyDown={event => {
          if (event.key === 'Escape' && event.currentTarget.open) {
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.open = false
            event.currentTarget.querySelector('summary')?.focus()
          }
        }}><summary aria-label="Chapter options" title="Chapter options"><DotsThree size={18} weight="bold"/></summary><div>
        <button type="button" disabled={disabled || switching} onClick={() => {setMode('rename'); setName(shownChapter); setChapterError('')}}>Rename chapter</button>
        <button type="button" disabled={disabled || switching || chapters.indexOf(shownChapter) <= 0} onClick={() => void change('up')}>Move up</button>
        <button type="button" disabled={disabled || switching || chapters.indexOf(shownChapter) >= chapters.length - 1} onClick={() => void change('down')}>Move down</button>
        <button type="button" disabled={disabled || switching} onClick={() => {setMode('delete'); setChapterError('')}}>Delete chapter</button>
      </div></details>}</div>}
      <div className="book-notebook-actions">
        <button type="button" aria-label={expanded?'Exit expanded view':'Expand notebook'} title={expanded?'Exit expanded view':'Expand notebook'} aria-pressed={expanded} onClick={()=>setExpanded(!expanded)}><CornersOut size={17}/></button>
        {version && <button type="button" aria-pressed={read} onClick={() => {setRead(!read);setPane('read')}}><BookOpen size={15} />{read ? 'Hide text' : 'Read alongside'}</button>}
        <button type="button" disabled={disabled} aria-label="Capture a quote" title="Capture a quote" onClick={onCapture}><Quotes size={17} aria-hidden /><span>Capture a quote</span></button>
        <button type="button" className="notebook-new-note" disabled={disabled || switching} onClick={() => void choose()}><Plus size={15} />New note</button>
        <div className="book-notebook-save" ref={setSaveTarget} />
      </div>
      {chapterError && <p role="alert">{chapterError}</p>}
      {read&&version&&<><label className="desk-split">Text width <input type="range" min={25} max={70} value={split} onChange={e=>{setSplit(+e.target.value);putDeskPref(book.id,'split',+e.target.value)}}/></label><button className="desk-mobile-switch" onClick={()=>setPane(pane==='read'?'write':'read')}>{pane==='read'?'Write':'Read'}</button></>}
    </div>
    {missing && <p role="status">The linked note is unavailable in this edition.</p>}
    <div style={{'--desk-split':split+'%'} as React.CSSProperties} className={'book-notebook-spread' + (read && version ? ' is-reading' : '')}>
      {read && version && <Suspense fallback={<p role="status">Opening edition text…</p>}><BookReadingPane key={version.id} book={book} chapter={shownChapter} title={source.title} version={version} disabled={disabled} /></Suspense>}
      <NoteEditor focusWriting={focusWriting} key={active.id} document={active} saved={linked.some(doc => doc.id === active.id)} book={book} disabled={disabled || switching}
        chapters={chapters} terms={terms} hash={hash} recovery={resume?.note.id === active.id ? resume : undefined} flushActive={flushActive} saveTarget={saveTarget} onCopy={copy => { setChosenId(copy.id); location.hash = bookHref(book.id, copy.id) }} />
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
  focusWriting: React.RefObject<string | null>
  chapters:string[]
  document: WritingDocument
  saved: boolean
  book: ShelfBook
  disabled: boolean
  terms: ConceptTerm[]
  hash: string
  flushActive: React.RefObject<(() => Promise<void>) | null>
  saveTarget: HTMLDivElement | null
  recovery?: ReturnType<typeof pendingBookNotes>[number]
  onCopy: (copy: WritingDocument) => void
}

function NoteEditor({ focusWriting, document: note, chapters, saved, book, disabled, terms, hash, flushActive, saveTarget, onCopy, recovery }: NoteEditorProps) {
  const [journalKey] = useState(() => recovery?.key ?? bookNoteKey(book.id))
  const [editor, setEditor] = useState<Editor | null>(null), [quote, setQuote] = useState<QuoteSelection | null>(null)
  useEffect(() => {
    if (editor && !editor.isDestroyed && !disabled && focusWriting.current === note.id) {
      focusWriting.current = null
      editor.view.dom.focus()
    }
  }, [editor, disabled, focusWriting, note.id])
  const [notice, setNotice] = useState(''), [copying, setCopying] = useState(false)
  const [recoveryAvailable, setRecoveryAvailable] = useState(true)
  const [confirmedAt, setConfirmedAt] = useState<number | null>(null)
  const [recentConfirmation, setRecentConfirmation] = useState(false)
  function confirm() { setRecentConfirmation(true); setConfirmedAt(Date.now()) }
  useEffect(() => {
    if (!confirmedAt) return
    const timeout = setTimeout(() => setRecentConfirmation(false), 8000)
    return () => clearTimeout(timeout)
  }, [confirmedAt])
  const committed = useRef((document: WritingDocument) => { clearBookNote(journalKey, document); confirm() })
  const { draft, update, status, error, flush } = useWritingDraft(note, !saved, committed.current, {
    initial: recovery?.journal?.draft,
    checkpoint(draft, baseline, inFlight) {
      try {
        rememberBookNote(journalKey, draft, baseline, inFlight)
        setRecoveryAvailable(true)
        return true
      } catch {
        setRecoveryAvailable(false)
        return false
      }
    }
  })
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
    for (const { line } of writingReferenceStructure(draft.content).connected) if (line.kind === 'topic') ids.add(line.target)
    return terms.filter(term => ids.has(term.id))
  }, [draft.content, terms])
  const inferredTitle = titleFromWords(draft.content)
  const autoTitle = !draft.title.trim() || draft.title === inferredTitle
  const displayedTitle = autoTitle ? '' : draft.title
  function write(content: WritingNode) {
    update(previous => ({
      content,
      ...(!previous.title.trim() || previous.title === titleFromWords(previous.content) ? { title: titleFromWords(content) } : {})
    }))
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
  const [manualSaving, setManualSaving] = useState(false), [manualError, setManualError] = useState('')
  useEffect(() => { if (saved && status === 'saved') setManualError('') }, [draft.updatedAt, saved, status])
  const saving = manualSaving || status === 'saving'
  const saveProblem = status === 'error' || !!manualError
  const statusText = saving ? 'Saving…' : saveProblem ? 'Save failed'
    : status === 'dirty' ? (recoveryAvailable ? 'Draft secured' : 'Unsaved changes')
    : saved ? (recentConfirmation ? 'Saved just now' : confirmedAt ? 'Saved at ' + new Date(confirmedAt).toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'}) : 'Saved to notebook') : 'Autosave on'
  const canSave = saved || !!draft.title.trim() || !!draft.content.content?.some(node => node.type !== 'paragraph' || node.content?.length)
  async function saveNote() {
    setManualSaving(true)
    setManualError('')
    try { await flush(); confirm() }
    catch (cause) { setManualError(cause instanceof Error ? cause.message : 'Could not save the note.') }
    finally { setManualSaving(false) }
  }
  const appearance = draft.appearance
  const defaults = defaultWritingAppearance()
  const standard = appearance.fontSize === defaults.fontSize && appearance.lineHeight === defaults.lineHeight
  return <div className="book-notebook-sheet" onKeyDown={event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.stopPropagation()
      if (!saving && !disabled && canSave) void saveNote()
    }
  }} style={{'--write-font':appearance.fontFamily==='serif'?'"EB Garamond", Georgia, serif' :appearance.fontFamily==='mono'?'monospace':'"Alte Haas", sans-serif','--write-size':(standard ? 19 : appearance.fontSize)+'px','--write-leading':standard ? 1.58 : appearance.lineHeight,'--write-width':appearance.pageWidth+'px'} as React.CSSProperties}>
    {saveTarget && createPortal(<>
      <span role="status" className="book-notebook-save-status" data-error={saveProblem || undefined} data-saved={saved && status === 'saved' && !saving && !saveProblem || undefined}
        title={saved && !saving && !saveProblem && status === 'saved' ? new Date(draft.updatedAt).toLocaleString() : undefined}>
        {saved && status === 'saved' && !saving && !saveProblem && <Check size={14} aria-hidden="true" />}{statusText}
      </span>
      <button type="button" className="notebook-save-note" aria-label="Save note" title="Save note (⌘/Ctrl+S)" disabled={disabled || !canSave} aria-disabled={saving || undefined}
        onClick={() => { if (!saving) void saveNote() }}><FloppyDisk size={15} aria-hidden="true" /></button>
    </>, saveTarget)}
    <RichEditor variant="notebook" documentId={note.id} content={draft.content} editable={!disabled}
      header={<textarea rows={1} className="book-notebook-title" aria-label="Note title" placeholder="Add a title…" value={editingTitle ?? displayedTitle} readOnly={disabled} maxLength={300}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          editor?.commands.focus('start')
        }
      }}
      onFocus={() => setEditingTitle(displayedTitle)} onBlur={() => setEditingTitle(null)}
      onChange={event => {
        const title = event.target.value.replace(/[\r\n]+/g, ' ')
        setEditingTitle(title)
        update({ title: title.trim() ? title : inferredTitle })
      }} />}
      topics={terms} conceptActions={{ terms, resolve: createTopic, onDesk:(kind,text,sentence)=>setDesk({kind,text,sentence}), onQuote: selection => void openQuote(selection) }}
      onInvalidContent={text => {
        try {
          rememberUnreadableBookNote(book.id, { id: note.id, title: draft.title, chapter: draft.chapter ?? '',
            content: { type: 'doc', content: text.split('\n').map(line => ({ type: 'paragraph', ...(line ? { content: [{type:'text', text:line}] } : {}) })) } })
        } catch { setNotice('Recovery storage is unavailable. Keep this notebook open and copy your text before leaving.') }
      }}
      onChange={write} onReady={ready => {
        setEditor(ready)
        const pos=deskPref(book.id,'caret:'+note.id,0)
        if(pos>0&&!['passage','connected'].some(key=>new URLSearchParams(hash.split('?')[1]).has(key)))ready.commands.setTextSelection(Math.min(ready.state.doc.content.size,pos))
        ready.on('selectionUpdate',()=>putDeskPref(book.id,'caret:'+note.id,ready.state.selection.head))
        const active = globalThis.document.activeElement
        if (!disabled && !new URLSearchParams(hash.split('?')[1]).has('legacyNote') && !window.matchMedia?.('(pointer: coarse)').matches &&
          (active === globalThis.document.body || active?.getAttribute('aria-label') === 'Close book details' || active?.textContent === 'New note')) {
          ready.view.dom.focus({ preventScroll: true })
        }
      }} />
    {(error || manualError) && <div className="book-notebook-error" role="alert"><p>{error || manualError}</p><button type="button" disabled={disabled || saving} onClick={() => void saveNote()}>Retry save</button>
      <button type="button" disabled={disabled || copying} onClick={() => void copy()}>Save my edits as a copy</button></div>}
    {!recoveryAvailable && status !== 'saved' && <p role="alert">Recovery storage is unavailable. Keep this notebook open until the save completes.</p>}
    {notice && <p role="status">{notice}</p>}
    {linked.length > 0 && <div className="book-notebook-concepts" aria-label="Concepts in this note">{linked.map(term => <a key={term.id} href={topicHref(term.id)}>{term.label}</a>)}</div>}
    {saved && <footer className="book-notebook-footer">
      <details><summary>Move note to chapter</summary><form onSubmit={e=>{e.preventDefault();const value=String(new FormData(e.currentTarget).get('chapter')??'').trim();update({chapter:value});putDeskPref(book.id,'chapter',value)}}><input name="chapter" aria-label="Destination chapter" list="note-chapter-list" defaultValue={draft.chapter??''} maxLength={500}/><datalist id="note-chapter-list">{chapters.map(c=><option key={c}>{c}</option>)}</datalist><button disabled={disabled}>Move note</button></form></details>
      <a href={'#/write?doc=' + encodeURIComponent(note.id)}>Writing Studio <ArrowSquareOut size={13} /></a></footer>}
    {desk && <DeskAction {...desk} book={book} chapter={draft.chapter??''} noteId={note.id} close={()=>setDesk(null)}/>}
    {quote && <QuoteCapture selection={quote.text} initialSource={{ bookId: book.id, locator:draft.chapter??'' }} origin={{ kind: 'writing', id: note.id, title: draft.title, authorship: 'unknown' }}
      onSaved={(id, text) => { const attached = editor && linkSavedQuote(editor, quote, id, text); setNotice(attached ? 'Quote saved and linked to your note.' : 'Quote saved to this edition.') }}
      onClose={() => setQuote(null)} />}
  </div>
}
