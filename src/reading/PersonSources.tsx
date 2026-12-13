import { authorProfile } from '../bookshelf/authorProfiles.ts'
import { StanfordReference } from './StanfordReference.tsx'
import { ThinkerNotebook } from './ThinkerNotebook.tsx'
import { epicFigure, thinkerPortrait, philosophyEntries, portraitInfo } from './thinkerPortraits.ts'
import { useMemo, useState } from 'react'
import { useBookshelf } from '../bookshelf/store.ts'
import type { ShelfBook } from '../bookshelf/types.ts'
import { useKnowledge } from '../knowledge/index.ts'
import { getStore, getWorldGeneration, useRepoStatus } from '../data/repo.ts'
import { usePersonalLibrary } from './personalLibrary.ts'
import type { ReadingTopic } from './types.ts'
import { restoreOfflinePortrait, saveThinkerPortrait, useReading } from './store.ts'
import './personSources.css'

async function thumbnail(file: File) {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 16 * 1024 * 1024) throw Error('Choose a JPG, PNG or WebP under 16 MB.')
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const size = Math.min(bitmap.width,bitmap.height)
    const context = canvas.getContext('2d')
    if (!context) throw Error('Could not open this image.')
    context.drawImage(bitmap,(bitmap.width-size)/2,(bitmap.height-size)/2,size,size,0,0,256,256)
    return canvas.toDataURL('image/webp',.85)
  } finally { bitmap.close() }
}
export function PersonSources({name, thinker = false, works}: {name:string; thinker?:boolean; works?:ShelfBook[]}) {
  const {sources} = usePersonalLibrary(), versions = useKnowledge(s=>s.versions), books = useBookshelf(s=>s.books)
  const topics = useReading(s=>s.topics)
  const [limit,setLimit] = useState(12)
  const canonical = name.trim().toLowerCase()
  const topic = thinker ? topics.find(t=>t.thinker && [t.name,...t.aliases ?? []].some(n=>n.toLowerCase()===canonical)) : undefined
  const entry = thinker && philosophyEntries.get(canonical)
  const figure = thinker ? epicFigure(name) : undefined
  const entries = useMemo(() => {
    const terms = [name,...topic?.aliases ?? []].map(n=>n.trim()).filter(Boolean)
    if (!terms.length) return []
    const escaped = terms.map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'))
    const match = new RegExp('(?<![\\p{L}\\p{N}])(?:'+escaped.join('|')+')(?![\\p{L}\\p{N}])','iu')
    const authored = works ?? books.filter(book=>!book.archivedAt && book.authors.some(author=>(topic && authorProfile(author, topics)?.id === topic.id) || terms.some(t=>t.toLowerCase()===author.trim().toLowerCase())))
    const authoredSources = new Set(authored.map(b=>b.sourceId))
    const rows = authored.map(book=>({href:'#/bookshelf?book='+encodeURIComponent(book.id),title:book.title,at:book.createdAt,kind:'Work by this author'}))
    const current = new Map(versions.map(v=>[v.id,v]))
    for (const source of sources) {
      if (authoredSources.has(source.id)) continue
      if (match.test(source.title) || match.test(current.get(source.currentVersionId)?.text ?? '')) {
        rows.push({href:'#/library?source='+encodeURIComponent(source.id),title:source.title,at:source.createdAt,kind:'Name mentioned'})
      }
    }
    return rows.sort((a,b)=>b.at-a.at || a.title.localeCompare(b.title))
  }, [name,topic,topics,works,books,versions,sources])
  return <section className="person-source-profile">
    {thinker && <PortraitControls name={name} topic={topic} preview/>}
    {figure && <p>{figure.description} <a href={'https://www.wikidata.org/wiki/'+figure.id} target="_blank" rel="noreferrer">Wikidata ↗</a>
      {!topic?.portrait && <> · Photo by {figure.credit}, <a href={figure.licenseUrl} target="_blank" rel="noreferrer">{figure.license}</a></>}</p>}
    {!entry && !figure && topic?.wikidataId && <p>{topic.publicDescription} <a href={'https://www.wikidata.org/wiki/'+topic.wikidataId} target="_blank" rel="noreferrer">Wikidata profile ↗</a></p>}
    {entry && <p>{entry.summary}</p>}
    {thinker && <StanfordReference name={name} aliases={topic?.aliases} description={topic?.publicDescription} />}
    {thinker && <ThinkerNotebook name={name} topic={topic} />}
    <h3>Library timeline</h3>{entries.length ? <ol>{entries.slice(0,limit).map(entry=><li key={entry.href}><small>Saved {new Date(entry.at).toLocaleDateString()} · {entry.kind}</small><a href={entry.href}>{entry.title}</a></li>)}</ol> : <p>No saved works or library mentions found for {name}.</p>}
    {entries.length>limit && <button onClick={()=>setLimit(n=>n+24)}>Show more sources</button>}
  </section>
}

export function PortraitControls({name,topic,preview=false}:{name:string;topic?:ReadingTopic;preview?:boolean}) {
  const writer = useRepoStatus(s=>s.writer)
  const [error,setError] = useState(''), [busy,setBusy] = useState(false)
  const original=thinkerPortrait(name,topic?.wikidataId)
  const info=portraitInfo(name,topic?.wikidataId)
  const image=topic?.portrait || (!topic?.skipPortraitLookup && original?.image)
  const source=topic?.portraitSource || topic?.portraitPage || (!topic?.portrait && !topic?.skipPortraitLookup && original?.source)
  async function portrait(file?:File,restore=false) {
    const store=getStore(), generation=getWorldGeneration()
    setBusy(true);setError('')
    try {
      const image=file ? await thumbnail(file) : undefined
      if (store!==getStore() || generation!==getWorldGeneration()) return
      if(restore && topic) await restoreOfflinePortrait(topic.id)
      else await saveThinkerPortrait(name,image)
    } catch(cause) {setError(cause instanceof Error ? cause.message : String(cause))} finally {setBusy(false)}
  }
  return <div className="person-source-portrait">
    {preview && image && <img src={image} alt={'Portrait of '+name}/>}
    {writer && <>
      <label className="person-source-upload">{image?'Change portrait':'Add portrait'}
        <input type="file" aria-label={'Portrait of '+name} accept="image/jpeg,image/png,image/webp" disabled={busy}
          onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void portrait(file)}}/></label>
      {topic && original && (topic.portrait || topic.skipPortraitLookup) ?
        <button disabled={busy} onClick={()=>void portrait(undefined,true)}>Restore original portrait</button> :
        topic && image && <button disabled={busy} onClick={()=>void portrait()}>{original?'Hide portrait':'Remove portrait'}</button>}
    </>}
    {source && <a href={source} target="_blank" rel="noreferrer">Portrait source</a>}
    {source && !topic?.portrait && info && <small>{info.credit} · {info.licenseUrl ? <a href={info.licenseUrl} target="_blank" rel="noreferrer">{info.license}</a> : info.license}</small>}
    {error && <p role="alert">{error}</p>}
  </div>
}
