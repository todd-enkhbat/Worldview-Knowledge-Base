import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowSquareOut, BookmarkSimple, CalendarBlank, Camera, CaretRight, Compass, Crosshair, GlobeHemisphereWest, MagnifyingGlass, MapPin, Path, ArrowLeft, ArrowUpRight, Plus, Users, X } from '@phosphor-icons/react'
import { crmAll } from '../crm/client.ts'
import { CrmAvatar } from '../crm/CrmControls.tsx'
import { subscribeRepo } from '../data/repo.ts'
import { AtlasMap } from './AtlasMap.tsx'
import { MapSources } from './MapSources.tsx'
import { contactPlaces, groupAtlasEntries, layerNames, locateEntry, locationIndex, photoVisit, photosDuringVisit, sourceNames, visitDuration, type AtlasEntry, type AtlasGroup } from './atlas.ts'
import { initializePlaces, nativePhotoId, usePlaces } from './store.ts'
import { useMapCalendars } from './useMapCalendars.ts'
import { trapKeys } from '../hud/DurabilityKit.tsx'
import './atlas.css'

const icons = { saved:BookmarkSimple, event:CalendarBlank, photo:Camera, person:Users, visit:Path }
function dateLabel(value: string | null) {
  if (!value) return ''
  const d=new Date(value)
  return Number.isFinite(d.getTime()) ? d.toLocaleString(undefined,{year:'numeric',month:'short',day:'numeric',...(!/^\d{4}-\d\d-\d\d$/.test(value) ? {hour:'numeric',minute:'2-digit'} as const : {timeZone:'UTC'})}) : value
}
function EntryPicture({entry}: {entry:AtlasEntry}) {
  const [picture,setPicture]=useState(''), Icon=icons[entry.kind]
  const id=entry.provider==='apple-photos' && entry.kind==='photo' ? nativePhotoId({...entry,kind:'photo',provider:'apple-photos'}) : null
  useEffect(()=>{
    let alive=true
    if(id && !entry.thumbnail) void window.worldviewDesktop?.photoPlaceThumbnail?.(id).then(src=>{if(alive && src)setPicture(src)}).catch(()=>{})
    return()=>{alive=false}
  },[id,entry.thumbnail])
  if (entry.kind==='person') return <CrmAvatar name={entry.title} assetId={entry.avatarAssetId} size={33}/>
  return entry.thumbnail || picture ? <img className="atlas-thumb" alt="" src={entry.thumbnail || picture}/> : <i className="atlas-kind-icon"><Icon size={17}/></i>
}
function PhotoDetail({photo, photos, visits, onClose, onPhoto}: {photo:AtlasEntry;photos:AtlasEntry[];visits:AtlasEntry[];onClose:()=>void;onPhoto:(photo:AtlasEntry)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [limit,setLimit]=useState(24)
  const context=useMemo(()=>photoVisit(photo,photos,visits),[photo,photos,visits])
  useLayoutEffect(()=>{
    const el=dialog.current, opener=document.activeElement
    el?.showModal()
    return ()=>{
      el?.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true})
    }
  },[])
  const others=context.photos.filter(p=>p.id!==photo.id)
  const span=visitDuration(context.photos.at(0)?.startedAt ?? null,context.photos.at(-1)?.startedAt ?? null)
  return <dialog className="atlas-photo-detail" ref={dialog} aria-label="Photo details" onCancel={e=>{e.preventDefault();onClose()}}>
    <header><h2>{photo.title}</h2><button type="button" aria-label="Close photo" onClick={onClose}><X/></button></header>
    <div className="atlas-photo-preview"><EntryPicture key={photo.id} entry={photo}/></div>
    <p><strong>{dateLabel(photo.startedAt) || 'Capture time unavailable'}</strong></p><p>{photo.address || photo.nearby || 'Recorded location'} · {photo.latitude?.toFixed(4)}°, {photo.longitude?.toFixed(4)}°</p>
    {context.visit ? <p><b>{visitDuration(context.visit.startedAt,context.visit.endedAt)} recorded visit</b> · {context.visit.title}</p> :
    <p>{others.length ? 'Photos span '+span+' at this location. Arrival and departure are unknown.' : 'Visit duration unavailable from this photo.'}</p>}
    {others.length>0 && <><h3>{others.length} other {others.length===1?'photo':'photos'} {context.visit?'during this visit':'taken nearby'}</h3><div className="atlas-photo-strip">{others.slice(0,limit).map(p=><button type="button" key={p.id} aria-label={'View '+p.title} onClick={()=>onPhoto(p)}><EntryPicture entry={p}/><small>{dateLabel(p.startedAt)}</small></button>)}</div>{others.length>limit && <button type="button" onClick={()=>setLimit(limit+24)}>More photos</button>}</>}
  </dialog>
}
function Records({group, photos,onPhoto}: {group:AtlasGroup; photos:AtlasEntry[];onPhoto:(p:AtlasEntry)=>void}) {
  const [limit,setLimit]=useState(18)
  return <div className="atlas-records">
    {group.entries.slice(0,limit).map(entry=>{
      const nearbyPhotos=photosDuringVisit(entry,photos)
      const duration = entry.kind==='visit' ? visitDuration(entry.startedAt,entry.endedAt) : ''
      if(entry.kind==='person') return <article className="atlas-person-card" key={entry.id}><EntryPicture entry={entry}/><div>
        <a className="atlas-person-name" href={entry.url || undefined}>{entry.title}<CaretRight size={13}/></a>
        {entry.detail && <p title={entry.detail}>{entry.detail}</p>}
        {!!entry.organizations?.length && <div className="atlas-person-orgs">{entry.organizations.map(org=>{
          const content=<>{org.logo && <CrmAvatar organization name={org.name} assetId={org.logo} size={19}/>}<span>{org.name}</span></>
          return org.linked ? <a key={org.id} href={'#/people?tab=companies&company='+encodeURIComponent(org.id)}>{content}</a> : <span key={org.id}>{content}</span>
        })}</div>}
      </div></article>
      return <article key={entry.id}>{entry.kind==='photo'?<button className="atlas-photo-button" aria-label={'View '+entry.title} onClick={()=>onPhoto(entry)}><EntryPicture entry={entry}/></button>:<EntryPicture entry={entry}/>}<div>
        <strong>{entry.kind==='photo'?<button className="atlas-photo-title" onClick={()=>onPhoto(entry)}>{entry.title}</button>:entry.url ? <a href={entry.url} target="_blank" rel="noreferrer noopener">{entry.title}<ArrowSquareOut size={11}/></a> : entry.title}</strong>
        <span>{[sourceNames[entry.provider],entry.account,entry.city && entry.approximate?'City estimate':''].filter(Boolean).join(' · ')}</span>
        <small>{[dateLabel(entry.startedAt),duration && duration+' visit',entry.address || (entry.nearby && 'Near '+entry.nearby),entry.detail].filter(Boolean).join(' · ')}</small>
        {nearbyPhotos.length>0 && <details className="atlas-visit-photos"><summary>{nearbyPhotos.length} {nearbyPhotos.length===1?'photo':'photos'} during this visit</summary><small>Captured within 500 m during the recorded visit.</small>{nearbyPhotos.slice(0,12).map(photo=><div key={photo.id}><button className="atlas-photo-button" aria-label={'View '+photo.title} onClick={()=>onPhoto(photo)}><EntryPicture entry={photo}/></button><span>{photo.title}<small>{dateLabel(photo.startedAt)}</small></span></div>)}{nearbyPhotos.length>12 && <small>Showing the first 12 photos.</small>}</details>}
        {entry.lists?.length ? <small>{entry.lists.map(list=>list.name).join(' · ')}</small> : null}
        {entry.visualLabels?.length ? <small>{entry.visualLabels.join(' · ')}</small> : null}
      </div></article>
    })}
    {limit<group.entries.length && <button type="button" onClick={()=>setLimit(limit+30)}>Show more records</button>}
  </div>
}
function PlaceDetails({groups:nearby,chosen,onChoose,photos,onPhoto,onLocate,close}: {
  groups:AtlasGroup[]; chosen?:AtlasGroup; onChoose:(group:AtlasGroup|null)=>void; photos:AtlasEntry[];
  onPhoto:(photo:AtlasEntry)=>void; onLocate:(group:AtlasGroup)=>void; close:()=>void
}) {
  const heading=useRef<HTMLHeadingElement>(null), [limit,setLimit]=useState(40)
  const [locations,setLocations]=useState(false)
  const regions=useMemo(()=>locationIndex(nearby),[nearby])
  const [regionId,setRegionId]=useState('')
  const region=regions.length===1 ? regions[0] : regions.find(item=>item.key===regionId)
  const groups=region?.groups ?? nearby
  const choosing=!region && !chosen
  const aggregate=useMemo(()=>({
    ...groups[0],id:'combined',title:region?.title ?? 'Nearby places',
    entries:groups.flatMap(group=>group.entries).sort((a,b)=>(b.startedAt ?? '').localeCompare(a.startedAt ?? ''))
  }),[groups,region])
  const groupId=groups[0].id
  const current=chosen ?? aggregate
  const counts=new Map<string,number>()
  for(const entry of current.entries) counts.set(entry.kind,(counts.get(entry.kind) ?? 0)+1)
  const labels:Record<string,[string,string]>={person:['person','people'],photo:['photo','photos'],event:['event','events'],visit:['visit','visits'],saved:['place','places']}
  useEffect(()=>{
    const el=heading.current
    el?.focus({preventScroll:true})
    if (el && el.getBoundingClientRect().top>innerHeight*.6) el.scrollIntoView({block:'start'})
  },[chosen?.id,groupId,regionId])
  return <section className="atlas-place-detail" aria-label="Explore location">
    <header><div><h3 ref={heading} tabIndex={-1}>{current.title}</h3>
      <p>{[...counts].map(([kind,n])=>n.toLocaleString()+' '+labels[kind][n===1?0:1]).join(' · ')}</p></div>
      <button aria-label="Close location" title="Back to places" onClick={close}><X size={18}/></button></header>
    <div className="atlas-location-actions">
      {!choosing && !chosen && regions.length>1 && <button onClick={()=>{setRegionId('');setLocations(false)}}><ArrowLeft size={14}/>{regions.length} places</button>}
      {!choosing && groups.length>1 && (chosen ? <button onClick={()=>{setLocations(true);onChoose(null)}}><ArrowLeft size={14}/>Locations</button> :
        <><button aria-pressed={!locations} onClick={()=>setLocations(false)}>Records</button>
        <button aria-pressed={locations} onClick={()=>setLocations(true)}>{groups.length.toLocaleString()} locations</button></>)}
      {!choosing && current.latitude!==null && <button onClick={()=>onLocate(current)}><Crosshair size={14}/>Zoom here</button>}
      {chosen && chosen.entries.every(e=>e.approximate) && <small>City estimate</small>}
    </div>
    <div className="atlas-panel-scroll" key={chosen?.id ?? regionId+String(locations)}>
      {choosing ? <>{regions.slice(0,limit).map(item=>
        <button className="atlas-place-row" key={item.key} onClick={()=>{setRegionId(item.key);setLocations(false)}}>
          <MapPin size={18} weight="duotone"/><span><strong>{item.title}</strong><small>{item.context}</small></span>
          <em>{item.total.toLocaleString()}</em><CaretRight size={13}/>
        </button>)}
        {regions.length>limit && <button className="atlas-more" onClick={()=>setLimit(limit+40)}>More places</button>}</> :
        !chosen && locations ? <>{groups.slice(0,limit).map(group=>{
        const first=group.entries[0]
        return <button key={group.id} className="atlas-place-row" onClick={()=>onChoose(group)}>
          <MapPin/><span><strong>{first.address || first.title || group.title}</strong>
          <small>{[first.startedAt?.slice(0,10),group.latitude?.toFixed(3)+'°, '+group.longitude?.toFixed(3)+'°'].filter(Boolean).join(' · ')}</small></span>
          <em>{group.entries.length}</em><CaretRight/></button>
      })}
      {groups.length>limit && <button className="atlas-more" onClick={()=>setLimit(limit+40)}>More locations</button>}</> :
        <Records key={current.id} group={current} photos={photos} onPhoto={onPhoto}/>}
    </div>
  </section>
}
export default function PlacesWorkspace() {
  const entries=usePlaces(s=>s.entries), placesError=usePlaces(s=>s.error), loaded=usePlaces(s=>s.loaded)
  const calendars=useMapCalendars()
  const [people,setPeople]=useState<AtlasEntry[]>([]), [peopleError,setPeopleError]=useState(''), [peopleLoading,setPeopleLoading]=useState(true)
  const [query,setQuery]=useState(''), [layer,setLayer]=useState(''), [account,setAccount]=useState(''), [selected,setSelected]=useState(''), [focus,setFocus]=useState<AtlasGroup | null>(null), [limit,setLimit]=useState(30)
  const search=useRef<HTMLInputElement>(null), results=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    void initializePlaces().catch(()=>{})
    let controller:AbortController | null=null
    function reload() {
      controller?.abort(); const next=new AbortController(); controller=next
      void Promise.all([crmAll('people',next.signal),crmAll('companies',next.signal)]).then(([rows,companies])=>{ if(!next.signal.aborted){ setPeople(contactPlaces(rows,companies)); setPeopleError('');setPeopleLoading(false) } }).catch(e=>{ if(!next.signal.aborted){setPeopleError(e instanceof Error?e.message:String(e));setPeopleLoading(false)} })
    }
    reload(); const stop=subscribeRepo(c=>{ if(c.type==='kv' && c.keys.includes('crm.v1'))reload() })
    window.addEventListener('worldview:crm-changed',reload)
    return()=>{controller?.abort();stop();window.removeEventListener('worldview:crm-changed',reload)}
  },[])
  const rows=useMemo(()=>[...entries.map(locateEntry),...calendars.cache.accounts.flatMap(a=>a.entries.map(locateEntry)),...people],[entries,calendars.cache.accounts,people])
  const accounts=useMemo(()=>Array.from(new Set(rows.map(e=>e.account).filter(Boolean))).sort(),[rows])
  const [openPhoto,setOpenPhoto]=useState<AtlasEntry|null>(null)
  const visits=useMemo(()=>rows.filter(r=>r.kind==='visit'),[rows])
  const photos=useMemo(()=>rows.filter(e=>e.kind==='photo' && e.startedAt && Number.isFinite(Date.parse(e.startedAt))).sort((a,b)=>Date.parse(a.startedAt!)-Date.parse(b.startedAt!)),[rows])
  const groups=useMemo(()=>groupAtlasEntries(rows,query,layer,account),[rows,query,layer,account])
  const chosen=groups.find(g=>g.id===selected)
  const count=groups.reduce((total,g)=>total+g.entries.length,0)
  const [expanded,setExpanded]=useState(false)
  const [sort,setSort]=useState('count')
  const regions=useMemo(()=>locationIndex(groups,sort),[groups,sort])
  const [opened,setOpened]=useState<string[]>([])
  const byId=useMemo(()=>new Map(groups.map(g=>[g.id,g])),[groups])
  const locations=useMemo(()=>opened.flatMap(id=>byId.get(id) ?? []),[byId,opened])
  const sources=useRef<HTMLDialogElement>(null)
  const previous=useRef({offset:0,id:'',origin:null as HTMLElement|null})
  const openGroups=useCallback((items:AtlasGroup[])=>{
    if (!items.length) return
    previous.current={offset:results.current?.scrollTop ?? 0,id:items[0].id,origin:document.activeElement as HTMLElement|null}
    setOpened(items.map(g=>g.id));setSelected(items.length===1 ? items[0].id : '')
  },[])
  function resetResults() {
    setOpened([]);setSelected('');setFocus(null);setLimit(30)
    if(results.current)results.current.scrollTop=0
  }
  function clear() {setQuery('');setLayer('');setAccount('');resetResults();search.current?.focus()}
  function closeLocation() {
    setOpened([]);setSelected('')
    requestAnimationFrame(()=>{
      const {offset,id,origin}=previous.current
      if(results.current)results.current.scrollTop=offset
      const target=origin?.isConnected ? origin : origin?.hasAttribute('data-region') ?
        results.current?.querySelector<HTMLElement>('[data-region="'+CSS.escape(id)+'"]') :
        document.querySelector<HTMLElement>('[data-marker-id="'+CSS.escape(id)+'"],[data-globe-marker="'+CSS.escape(id)+'"]')
      const fallback=expanded?document.querySelector<HTMLElement>('.atlas-projections button'):search.current
      const restore=target ?? fallback
      restore?.focus({preventScroll:true})
    })
  }
  useEffect(()=>{
    function shortcut(e:KeyboardEvent) {
      if (e.key!=='/' || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || document.querySelector('dialog[open]') ||
        (e.target as Element)?.closest?.('input,textarea,select,[contenteditable]')) return
      e.preventDefault();search.current?.select()
    }
    if(!expanded) window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[expanded])
  const loading=!loaded || peopleLoading
  const filters=query || layer || account
  const totals=useMemo(()=>{
    const sums=new Map<string,number>()
    for(const entry of rows)if(!account || entry.account===account)sums.set(entry.kind,(sums.get(entry.kind)??0)+1)
    return sums
  },[rows,account])
  return <div className="world-atlas">
    <header className="atlas-title">
      <div><h2>Atlas</h2>
        <p role="status">{loading?'Finding your places…':groups.length.toLocaleString()+(groups.length===1?' location':' locations')+' · '+count.toLocaleString()+(count===1?' record':' records')}</p></div>
      <div className="atlas-controls">
        <label className="atlas-search"><MagnifyingGlass size={17}/>
          <input ref={search} type="search" aria-label="Search your atlas" placeholder="Search your atlas" value={query}
            onKeyDown={e=>{if(e.key==='Enter' && regions.length && !e.nativeEvent.isComposing)openGroups(regions[0].groups)}}
            onChange={e=>{setQuery(e.target.value);resetResults()}}/>
          {query ? <button type="button" aria-label="Clear atlas search" onClick={()=>{setQuery('');resetResults();search.current?.focus()}}><X size={16}/></button>:<kbd>/</kbd>}
        </label>
        <button className="atlas-source-jump" aria-haspopup="dialog" onClick={()=>sources.current?.showModal()}><Plus size={17}/>Add & sync</button>
      </div>
    </header>
    <div className="atlas-filter-bar">
      <div className="atlas-layers" role="group" aria-label="Map layers">{['',...Object.keys(layerNames)].map(k=>{
        const key=k as keyof typeof icons, Icon=icons[key] ?? GlobeHemisphereWest
        return <button key={key} type="button" aria-pressed={layer===key} onClick={()=>{setLayer(key);resetResults()}}><Icon size={16}/>{layerNames[key] ?? 'All'}{key && <small>{(totals.get(key)??0).toLocaleString()}</small>}</button>
      })}</div>
      <div className="atlas-secondary">
        {accounts.length>0 && <select aria-label="Filter by source account" value={account} onChange={e=>{setAccount(e.target.value);resetResults()}}><option value="">All accounts</option>{accounts.map(a=><option key={a}>{a}</option>)}</select>}
        {filters && <button onClick={clear}>Clear <X size={13}/></button>}
        <a href={'#/people?tab=people&network='+encodeURIComponent(query)}>People network <ArrowUpRight size={14}/></a>
      </div>
    </div>
    <div className={'atlas-layout'+(expanded?' is-expanded':'')} role={expanded?'dialog':undefined} aria-label={expanded?'Expanded atlas':undefined} aria-modal={expanded || undefined}
      onKeyDown={e=>{
        if(e.key==='Escape' && locations.length){e.preventDefault();closeLocation();return}
        if(expanded && e.key==='Tab')trapKeys(e,e.currentTarget,null)
      }}>
      <AtlasMap expanded={expanded} onExpand={setExpanded} groups={groups} active={selected || locations[0]?.id || ''} select={openGroups} focus={focus}/>
      {locations.length ? <PlaceDetails key={locations[0].id} groups={locations} chosen={chosen} onChoose={g=>setSelected(g?.id ?? '')} photos={photos} onPhoto={setOpenPhoto} onLocate={g=>setFocus({...g})} close={closeLocation}/> :
        <section className="atlas-index">
          <header><h3>Places <span>{regions.length.toLocaleString()}</span></h3>
            <select aria-label="Sort places" value={sort} onChange={e=>{setSort(e.target.value);resetResults()}}>
              <option value="count">Most records</option><option value="recent">Most recent</option><option value="name">Name A–Z</option>
            </select>
          </header>
          <div className="atlas-index-scroll" ref={results}>{regions.length ? <>{regions.slice(0,limit).map(region=>{
            const first=region.groups[0]
            const summary=region.groups.length>1 ? region.groups.length.toLocaleString()+' locations' : sourceNames[first.entries[0].provider]
            return <button type="button" className="atlas-place-row" data-region={first.id} key={region.key} onClick={()=>openGroups(region.groups)}>
              <MapPin size={18} weight={first.latitude===null?'light':'duotone'}/>
              <span><strong>{region.title}</strong><small>{[region.context,sort==='recent' && region.latest ? region.latest.slice(0,10):summary].filter(Boolean).join(' · ')}</small></span>
              <em>{region.total.toLocaleString()}</em><CaretRight size={13}/></button>
          })}{limit<regions.length && <button type="button" className="atlas-more" onClick={()=>setLimit(limit+50)}>Show more places</button>}</> :
            <div className="atlas-empty"><Compass size={28}/><strong>{loading?'Loading places…':filters?'No matching locations':'Your atlas starts here'}</strong>
              {!loading && <button className="atlas-source-jump" onClick={()=>{setExpanded(false);if(filters)clear();else sources.current?.showModal()}}>{filters?'Clear filters':'Add places'}</button>}
            </div>}
          </div>
        </section>}
    </div>
    {(peopleError || placesError) && <p role="alert" className="atlas-error">{[placesError,peopleError].filter(Boolean).join(' · ')}</p>}
    {openPhoto && <PhotoDetail photo={openPhoto} photos={photos} visits={visits} onPhoto={setOpenPhoto} onClose={()=>setOpenPhoto(null)}/>}
    <dialog ref={sources} aria-labelledby="atlas-sources-title" className="atlas-sources">
      <header><h2 id="atlas-sources-title">Add & sync places</h2><button aria-label="Close sources" onClick={()=>sources.current?.close()}><X size={18}/></button></header>
      <MapSources calendars={calendars}/>
    </dialog>
  </div>
}
