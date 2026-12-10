import { useState } from 'react'
import { ArrowUpRight, LinkSimple, X } from '@phosphor-icons/react'
import { useWriting } from '../writing/store.ts'
import { folderTrail } from './hierarchy.ts'
import { linkReadingDraft, useReading } from './store.ts'
import { writingFilingItem } from './personalLibrary.ts'

export function ReadingProjects({ sourceId, disabled }: { sourceId: string; disabled: boolean }) {
  const docs = useWriting(state => state.docs)
  const items = useReading(state => state.items)
  const folders = useReading(state => state.folders)
  const [open, setOpen] = useState(false), [query, setQuery] = useState('')
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const filing = new Map(items.map(item => [item.sourceId, item]))
  const linked = new Set(filing.get(sourceId)?.researchDraftIds)
  const available = docs.filter(doc => !doc.archivedAt).sort((a,b) => b.updatedAt - a.updatedAt)
  const options = open ? available.filter(doc => !linked.has(doc.id)).map(doc => ({
    doc, path: folderTrail(folders, writingFilingItem(filing, doc)?.folderId ?? null).map(f => f.name).join(' / '),
  })).filter(row => (row.doc.title + ' ' + row.path).toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8) : []
  async function toggle(id: string, add: boolean) {
    setBusy(true); setError('')
    try { await linkReadingDraft(sourceId, id, add); setOpen(false); setQuery('') }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  return <section className="reading-projects" aria-label="Linked writing">
    <button type="button" className="knowledge-text-button" aria-expanded={open} disabled={disabled || busy} onClick={() => setOpen(!open)}>
      <LinkSimple size={16}/>{open ? 'Close picker' : 'Link to writing'}
    </button>
    {available.filter(doc => linked.has(doc.id)).map(doc => <div key={doc.id}>
      <a href={'#/write?' + new URLSearchParams({ doc: doc.id, research: sourceId })}>{doc.title || 'Untitled draft'} <ArrowUpRight size={13}/></a>
      <button type="button" disabled={disabled || busy} className="knowledge-icon-button" aria-label={'Unlink ' + doc.title} onClick={() => void toggle(doc.id, false)}><X size={13}/></button>
    </div>)}
    {open && <section>
      <p>Show this article, highlights and notes in the draft’s Research panel. You choose what to insert.</p>
      <input type="search" autoFocus aria-label="Find a writing file" placeholder="Search drafts or folders…" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); setOpen(false) }
      }}/>
      {options.map(({ doc, path }) => <button type="button" key={doc.id} disabled={disabled || busy} onClick={() => void toggle(doc.id, true)}>
        {doc.title || 'Untitled draft'}<small>{path || 'Writing Studio'}</small>
      </button>)}
      {!options.length && <p>No matching drafts. <a href="#/write">Open Writing Studio</a></p>}
    </section>}
    {error && <p role="alert">{error}</p>}
  </section>
}
