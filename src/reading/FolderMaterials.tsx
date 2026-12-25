import { useState } from 'react'
import { BookOpen, Browser, FileText, MagnifyingGlass } from '@phosphor-icons/react'
import { ReadingDialog } from './ReadingDialog.tsx'
import { folderTrail } from './hierarchy.ts'
import type { ReadingFolder } from './types.ts'

export type FolderMaterial = {
  id: string
  title: string
  kind: string
  folderId: string | null
  href: string
  detail: string
}

export function FolderMaterials({ files, folders, destination, busy, error, close, file }: {
  files: FolderMaterial[]
  folders: ReadingFolder[]
  destination: ReadingFolder
  busy: boolean
  error: string
  close: () => void
  file: (ids: string[]) => void
}) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('All')
  const [limit, setLimit] = useState(50)
  const [selected, setSelected] = useState(new Set<string>())
  const available = files.filter(item => item.folderId !== destination.id)
  const matches = available.filter(item => (kind === 'All' || item.kind === kind) &&
    (item.title + ' ' + item.detail).toLowerCase().includes(query.trim().toLowerCase()))
  const visible = matches.slice(0, limit)
  const moving = available.filter(item => selected.has(item.id) && item.folderId).length
  const all = visible.length > 0 && visible.every(item => selected.has(item.id))
  function toggle(ids: string[], checked: boolean) {
    setSelected(previous => {
      const next = new Set(previous)
      for (const id of ids) {
        if (!checked) next.delete(id)
        else if (next.size < 500) next.add(id)
      }
      return next
    })
  }
  return <ReadingDialog title="Add from Library" onClose={() => { if (!busy) close() }}>
    <div className="folder-picker">
      <p>Adding to <strong>{destination.name}</strong></p>
      <div className="folder-picker-tools">
        <div><MagnifyingGlass size={17}/><input type="search" aria-label="Search library files" placeholder="Search files" data-dialog-initial-focus value={query}
          onChange={event => { setQuery(event.target.value); setLimit(50) }}/></div>
        <select aria-label="File type" value={kind} onChange={event => { setKind(event.target.value); setLimit(50) }}>
          <option value="All">All types</option>
          {[...new Set(available.map(item => item.kind))].sort().map(type => <option key={type} value={type}>{type === 'Article' ? 'Articles' : type}</option>)}
        </select>
      </div>
      <div className="folder-picker-count"><span>{matches.length} available</span>
        {!!visible.length && <button disabled={busy} onClick={() => toggle(visible.map(item => item.id), !all)}>{all ? 'Clear visible' : 'Select visible'}</button>}
      </div>
      <div className="folder-picker-list">
        {visible.map(item => {
          const Icon = item.kind === 'Article' ? Browser : item.kind === 'Book' ? BookOpen : FileText
          const path = folderTrail(folders, item.folderId).map(folder => folder.name).join(' / ')
          return <label key={item.id}>
            <input type="checkbox" checked={selected.has(item.id)} disabled={busy || (!selected.has(item.id) && selected.size >= 500)}
              onChange={event => toggle([item.id], event.target.checked)}/>
            <Icon size={19}/><span>{item.title}<small>{[item.kind, item.detail, path && 'In ' + path].filter(Boolean).join(' · ')}</small></span>
          </label>
        })}
        {!matches.length && <p>{available.length ? 'No matches. Try a different title or file type.' : 'No other files to add. Upload files or save an article here.'}</p>}
        {matches.length > limit && <button className="knowledge-button" onClick={() => setLimit(limit + 50)}>Show more</button>}
      </div>
      {moving > 0 && <p role="status">{moving === 1 ? 'One file will move from its current folder.' : moving + ' files will move from their current folders.'} To keep a file in place, mention it with @ in the description.</p>}
      {selected.size >= 500 && <p>Up to 500 files can be added at a time.</p>}
      {error && <p role="alert" className="knowledge-error">{error}</p>}
      <footer><button className="knowledge-button" disabled={busy} onClick={close}>Cancel</button>
        <button className="knowledge-button is-primary" disabled={busy || !selected.size} onClick={() => file([...selected])}>
          {busy ? 'Adding…' : selected.size ? (moving ? 'Move ' : 'Add ') + selected.size + (selected.size === 1 ? ' file' : ' files') : 'Add files'}
        </button>
      </footer>
    </div>
  </ReadingDialog>
}
