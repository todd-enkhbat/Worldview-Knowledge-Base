import { ArrowUpRight, Graph, LinkSimple, List, MagnifyingGlass, Plus, SquaresFour, Tag, X } from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useBookshelf } from '../bookshelf/store.ts'
import { useRepoStatus } from '../data/repo.ts'
import { buildGraphModel } from '../reading/graphModel.ts'
import { usePersonalLibrary } from '../reading/personalLibrary.ts'
import { useReading } from '../reading/store.ts'
import { resolveTopics } from '../reading/topics.ts'
import { eras } from '../reading/types.ts'
import { useIdentities } from './useIdentities.ts'
import { directory, filterFiles, scopes, sorts, type FileRecord, type Scope } from './directory.ts'
import { Portrait, Spectrum } from './Artwork.tsx'
import { NewFile, lives } from './Editors.tsx'
import { GraphLinks, Network } from './Network.tsx'
import { TagEditor } from './TagEditor.tsx'
import { uniqueTags } from './tags.ts'
import { NameFile } from './NameFile.tsx'
import './profiles.css'

const views = [['gallery','Gallery',SquaresFour],['index','Index',List],['graph','Graph',Graph]] as const
const count = new Intl.NumberFormat()
const pageSize = 40

function RecordLink({file,href,edit}:{file:FileRecord;href:string;edit?:()=>void}) {
  const {name,role,dates,era,life,contact,books} = file
  const caption = [role, dates || (era !== 'Unknown' && era), life === 'Living' && life].filter(Boolean)
  const detail = contact?.companyNames?.[0] || books[0]?.title || (file.description !== role && file.description.replace(/\s*\([^()]+\)$/,'').trim()) || contact?.emails?.[0]
  const stats = [books.length>0 && books.length+(books.length===1?' book':' books'),
    file.count+' '+(file.count===1?'link':'links')].filter(Boolean).join(' · ')
  return <article className="pf-tile">
    <a className="pf-record" href={href} title={[name,...caption,detail,stats,...file.tags].filter(Boolean).join(' · ')}>
      <Portrait file={file} />
      <div className="pf-record-info"><strong>{name}</strong><small>{caption.join(' · ')}</small>
        {detail && <small className="pf-detail">{detail}</small>}
        {!!file.tags.length && <span className="pf-labels"><span>{file.tags[0]}</span>{file.tags.length>1 && ' +'+(file.tags.length-1)}</span>}
      </div>
      <span className="pf-stats">{stats}</span><ArrowUpRight size={16} className="pf-open"/>
    </a>
    {edit && <button className="pf-edit-tag" onClick={edit} title="Edit tags" aria-label={'Edit tags for '+name}><Tag size={16} weight={file.tags.length?'fill':'regular'}/></button>}
  </article>
}

export default function Profiles({hash}:{hash:string}) {
  const { sources,nodes,writings } = usePersonalLibrary()
  const { topics,items,connections,profileTags,loaded,error } = useReading()
  const books = useBookshelf(s=>s.books), writer = useRepoStatus(s=>s.writer)
  const {index,crm} = useIdentities(topics,books,true,true)
  const graph = useMemo(()=>buildGraphModel(sources, topics, items, connections, nodes, writings, books, undefined, index, true),
    [sources,topics,items,connections,nodes,writings,books,index])
  const canonical = useMemo(()=>resolveTopics(sources, topics, items),[sources, topics, items])
  const {files,lookup} = useMemo(()=>directory(index,canonical,graph,profileTags),[index,canonical,graph,profileTags])
  const params = new URLSearchParams(hash.split('?')[1])
  const fileKey = params.get('file'), file = fileKey && lookup.get(fileKey)
  const view = params.get('view') || 'gallery'
  const currentScope = params.get('scope') || ''
  const scope = Object.hasOwn(scopes,currentScope) ? currentScope as Scope :
    currentScope==='contacts' || (!currentScope && file && file.key.startsWith('crm:')) ? 'people' :
      !currentScope && file && file.concept ? 'concepts' : 'authors'
  const philosophers=currentScope==='philosophers'
  const [tag,setTag] = useState(''), [kind,setKind] = useState(''), [editing,setEditing] = useState('')
  const tagging = lookup.get(editing)
  const options = useMemo(()=>uniqueTags(files.flatMap(f=>f.tags)).sort((a,b)=>a.localeCompare(b)),[files])
  const available = useMemo(()=>uniqueTags(files.filter(f=>f.category.includes(scope)).flatMap(f=>f.tags)).sort((a,b)=>a.localeCompare(b)),[files,scope])
  const [query,setQuery] = useState(''), [era,setEra] = useState(''), [life,setLife] = useState('')
  const [sort,setSort] = useState<keyof typeof sorts>('featured'), [creating,setCreating] = useState(false)
  const [limit,setLimit] = useState(pageSize), [center,setCenter] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const visible = useMemo(()=>filterFiles(files,scope,query,era,life,sort,tag,kind),[files,scope,query,era,life,sort,tag,kind])
  const focus = visible.find(row=>row.key===center) ?? visible[0]
  const counts = useMemo(()=>{
    const totals = {all:0,people:0,philosophers:0,authors:0,published:0,linked:0,concepts:0}
    for(const row of files) for(const key of row.category) totals[key]++
    return totals
  },[files])
  useEffect(()=>{setLimit(pageSize)},[query,era,life,scope,sort,tag,kind])
  useEffect(()=>{
    setQuery(''); setEra(''); setLife(''); setTag(''); setCenter('')
    setKind(philosophers?'philosophers':'')
  },[scope,philosophers])
  useEffect(()=>{ if (tag && !available.includes(tag)) setTag('') },[available,tag])
  useEffect(()=>{ setEditing('') },[hash])
  useEffect(()=>{
    if (fileKey) return
    function find(e:KeyboardEvent) {
      if (e.key!=='/' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable],dialog')) return
      if (document.querySelector('dialog[open]') || !search.current) return
      e.preventDefault(); search.current.select()
    }
    window.addEventListener('keydown',find)
    return ()=>window.removeEventListener('keydown',find)
  },[fileKey])
  function route(next:{scope?:string;view?:string;file?:string} = {}) {
    const values = new URLSearchParams()
    const lens = next.scope ?? scope, display = next.view ?? view
    values.set('scope',lens)
    if (display!=='gallery') values.set('view',display)
    if (next.file) values.set('file',next.file)
    return '#/profiles'+(values.size?'?'+values:'')
  }
  const open = (key:string)=>route({file:key})
  const pending = !loaded || (crm.loading && !crm.data.rows.length)
  const failure = crm.error || error
  function reset() { setQuery('');setLife('');setEra('');setTag('');setKind('');setSort('featured');search.current?.focus() }

  return <section className="pf" aria-label="Profiles" data-view={view}>
    {writer && tagging && <TagEditor key={'tag:'+tagging.key} file={tagging} options={options} people={scope==='people'} close={()=>setEditing('')}/>}
    {failure && <div className="pf-warning" role="alert">{failure}{crm.error && <button className="pf-btn" onClick={crm.refresh}>Retry contacts</button>}</div>}
    {file ? <NameFile key={file.key} file={file} editTags={()=>setEditing(file.key)} files={files} lookup={lookup} graph={graph} canonical={canonical} contacts={crm.data.rows} back={route()} open={open}/> :
      fileKey ? <div className="pf-empty">{pending && !failure ? <p role="status">Opening file…</p> : <><h2>File unavailable</h2><a href={route()}>Browse all profiles</a></>}</div> : <>
      <header className="pf-mast">
        <Spectrum/>
        <div className="pf-heading"><h2>People <em>&amp;</em> ideas</h2>
          <p>{pending ? 'Opening your collection…' : count.format(counts.authors)+' authors & thinkers  ·  '+count.format(counts.people)+' CRM contacts  ·  '+count.format(counts.concepts)+' concepts'}</p></div>
        {writer && <button className="pf-btn pf-solid" aria-expanded={creating} onClick={()=>setCreating(!creating)}>{creating?<X/>:<Plus/>}New file</button>}
      </header>
      {creating && <NewFile files={files} close={()=>setCreating(false)}/>}
      <div className="pf-tools">
        <label className="pf-search"><MagnifyingGlass size={18}/><input ref={search} type="search" spellCheck={false} aria-label="Search profiles" placeholder="Search names, books, tags…" value={query} onChange={e=>setQuery(e.target.value)}/>{!query && <kbd>/</kbd>}</label>
        <nav aria-label="Profile views">{views.map(([key,title,Icon])=><a aria-current={view===key?'page':undefined} key={key} href={route({view:key})}><Icon size={16}/>{title}</a>)}</nav>
      </div>
      <div className="pf-filters">
        <nav aria-label="Profile categories">{(['authors','people','concepts'] as const).map(key=><a key={key} aria-current={scope===key?'page':undefined} href={route({scope:key})}>{key!=='concepts' && <b aria-hidden="true">{key==='people'?'@':'@@'}</b>}{scopes[key]} <small>{count.format(counts[key])}</small></a>)}</nav>
        <div className="pf-sort">
          {scope!=='concepts' && <a className="pf-overlap" href={route({scope:scope==='linked'?'authors':'linked'})} aria-current={scope==='linked'?'page':undefined} title="Authors and thinkers also in People"><LinkSimple size={14}/>In both <small>{count.format(counts.linked)}</small></a>}
          {(available.length>0 || tag) && <select aria-label="Filter by tag" value={tag} onChange={e=>setTag(e.target.value)}><option value="">All tags</option>{available.map(label=><option key={label}>{label}</option>)}</select>}
          {scope==='authors' && <select aria-label="Filter authors and thinkers" value={kind} onChange={e=>setKind(e.target.value)}><option value="">All roles</option><option value="philosophers">Philosophers</option><option value="published">On my shelf</option></select>}
          {scope!=='concepts' && <>
            <select aria-label="Filter by era" value={era} onChange={e=>setEra(e.target.value)}><option value="">All eras</option>{[...eras,'Unknown'].map(e=><option key={e}>{e}</option>)}</select>
            <select aria-label="Filter by life status" value={life} onChange={e=>setLife(e.target.value)}><option value="">Life status</option>{lives.map(l=><option key={l}>{l}</option>)}</select>
          </>}
          <select aria-label="Sort profiles" value={sort} onChange={e=>setSort(e.target.value as keyof typeof sorts)}>{Object.entries(sorts).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
        </div>
      </div>
      {(query || era || life || kind || tag) && <div className="pf-result"><span role="status">{count.format(visible.length)} {visible.length===1?'result':'results'}</span><button onClick={reset}>Clear filters <X size={14}/></button></div>}
      {pending && !failure ? <div className="pf-gallery pf-loading" role="status" aria-label="Loading files">{Array.from({length:5},(_,i)=><span key={i}/>)}</div>
        : !visible.length ? <div className="pf-empty"><h3>{counts[scope]?'No matches':scope==='linked'?'No linked profiles yet':'No '+scopes[scope].toLowerCase()+' yet'}</h3>
          {counts[scope] ? <button className="pf-btn" onClick={reset}>Clear filters</button> : scope==='people'?<a className="pf-btn" href="#/people">Open CRM</a>:<p>{scope==='linked'?'Open an author or thinker and choose Link CRM contact.':'Create a file, add a book, or mention someone in your writing.'}</p>}</div>
        : view==='graph' && focus ? <div className="pf-map">
          <div className="pf-choices" aria-label="Choose a center">
            {visible.slice(0,limit).map(row=><button key={row.key} aria-pressed={row===focus} onClick={()=>setCenter(row.key)}><Portrait file={row}/><span>{row.name}</span><small>{row.count}</small></button>)}
            {limit<visible.length && <button onClick={()=>setLimit(limit+pageSize)}>Show more</button>}
          </div>
          <div><Network key={focus.key} file={focus} lookup={lookup} graph={graph} open={open}/>
            <div className="pf-actions"><GraphLinks file={focus}/></div></div>
        </div> : <>
          <div className={view==='index'?'pf-index':'pf-gallery'} key={view}>
            {visible.slice(0,limit).map(row=><RecordLink key={row.key} file={row} edit={writer?()=>setEditing(row.key):undefined} href={open(row.key)}/>)}
          </div>
          {limit<visible.length && <div className="pf-more"><button className="pf-btn" onClick={()=>setLimit(limit+pageSize)}>Show more · {count.format(visible.length-limit)} remaining</button></div>}
        </>}
    </>}
  </section>
}
