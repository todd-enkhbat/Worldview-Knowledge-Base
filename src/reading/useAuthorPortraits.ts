import { sameThinkerIdentity } from './thinkerIdentity.ts'
import {useWriting} from '../writing/store.ts'
import {useEffect,useMemo,useRef} from 'react'
import {useBookshelf} from '../bookshelf/store.ts'
import {useKnowledge} from '../knowledge/index.ts'
import {getStore,getWorldGeneration,isRepoReady} from '../data/repo.ts'
import {parseVaultMetadata} from '../knowledge/vault.ts'
import {lookupThinker,mergeDuplicateThinkers,saveThinker,saveThinkerPortrait,useReading} from './store.ts'
import {philosophyEntries,thinkerPortrait} from './thinkerPortraits.ts'

export function useAuthorPortraits(enabled:boolean) {
  const saving = useRef(new Set<string>())
  const books=useBookshelf(s=>s.books), topics=useReading(s=>s.topics), loaded=useReading(s=>s.loaded)
  const sources=useKnowledge(s=>s.sources), versions=useKnowledge(s=>s.versions)
  const writings=useWriting(s=>s.docs)
  const names=useMemo(()=>{
    const all=new Set(books.filter(b=>!b.archivedAt).flatMap(b=>b.authors))
    const explicit=new Set(all)
    const nameLike = /^\p{Lu}[\p{L}.’’-]+(?: (?:de|van|von|du|da|del|la|di|der|\p{Lu}[\p{L}.’’-]+)){1,6}$/u
    for(const t of topics) if(t.thinker) all.add(t.name)
    for(const doc of writings) if(!doc.archivedAt && nameLike.test(doc.title)) all.add(doc.title)
    const current=new Map(versions.map(v=>[v.id,v]))
    for(const s of sources) {
      const version=current.get(s.currentVersionId)
      if(s.deleted || s.excluded) continue
      const title=s.title.replace(/\.(md|markdown)$/i,'').trim()
      if(nameLike.test(title)) all.add(title)
      if(!(s.kind==='obsidian' || s.externalId.startsWith('obsidian-vault:') || /\.(md|markdown)$/i.test(version?.originalName ?? ''))) continue
      if(philosophyEntries.has(title.toLowerCase()) || thinkerPortrait(title)) {all.add(title);explicit.add(title)}
      const note=parseVaultMetadata(version?.text ?? '')
      for(const key of ['author','authors','philosopher','philosophers','thinkers','character','characters']) {
        const value=note.properties[key]
        for(const entry of Array.isArray(value)?value:[value]) if(typeof entry==='string') {const name=entry.replace(/^\[+|\]+$/g,'').split('|')[0].trim();explicit.add(name);all.add(name)}
      }
      for(const link of note.links) if(thinkerPortrait(link.target) || /^\p{Lu}[\p{L}.'’-]+(?: (?:de|van|von|du|da|del|la|di|der|\p{Lu}[\p{L}.'’-]+)){1,6}$/u.test(link.target)) all.add(link.target)
    }
    const skip=new Set(topics.filter(t=>t.portrait || t.skipPortraitLookup || t.profile?.crmId).flatMap(t=>[t.name,...t.aliases??[]]).map(n=>n.toLowerCase()))
    const known=new Set(topics.filter(t=>t.thinker).flatMap(t=>[t.name,...t.aliases??[]]).map(n=>n.toLowerCase()))
    const ids = new Map(topics.filter(t=>t.thinker && t.wikidataId).map(t=>[t.name,t.wikidataId]))
    const lookup = [...all].filter(n=>n.trim() && n.length<=200 && !skip.has(n.toLowerCase()) && !thinkerPortrait(n,ids.get(n)))
      .map(name=>({name,wikidataId:ids.get(name)}))
      .sort((a,b)=>Number(!!b.wikidataId)-Number(!!a.wikidataId))
    return {create:[...all].filter(n=>n.trim() && n.length<=160 && !known.has(n.toLowerCase()) && (explicit.has(n) || thinkerPortrait(n) || philosophyEntries.has(n.toLowerCase()))),lookup}
  },[books,topics,sources,versions,writings])
  useEffect(()=>{
    if(!enabled || !loaded || !isRepoReady()) return
    const controller=new AbortController(),store=getStore(),generation=getWorldGeneration()
    let running=false
    async function scan(){
      if(running) return
      running=true
      try {
      if (topics.some((topic,index)=>topics.slice(index+1).some(other=>sameThinkerIdentity(topic,other)))) await mergeDuplicateThinkers()
      for(const name of names.create) {
        if(controller.signal.aborted) return
        await saveThinker(name)
      }
      for(const {name,wikidataId} of names.lookup) {
        if(controller.signal.aborted) return
        const cacheKey='author-portrait-retry:v2:'+(wikidataId ?? name.normalize('NFKC').toLowerCase())
        if(saving.current.has(cacheKey) || Number(sessionStorage.getItem(cacheKey))>Date.now()) continue
        try {
          const match = await lookupThinker(name,wikidataId)
          if(controller.signal.aborted || !isRepoReady() || store!==getStore() || generation!==getWorldGeneration()) return
          if (!match?.portrait) {
            const retryAt = String(Date.now()+86400000)
            sessionStorage.setItem(cacheKey,retryAt)
            if (match) sessionStorage.setItem('author-portrait-retry:v2:'+match.wikidataId,retryAt)
          }
          if (match && (!wikidataId || match.portrait)) {
            // The store refreshes before committing. Ignore that still-blank snapshot.
            saving.current.add(cacheKey)
            try { await saveThinkerPortrait(name,match.portrait,match.source,match) }
            finally { saving.current.delete(cacheKey) }
          }
        } catch {
          // Navigation can interrupt an in-flight lookup. The next scan retries it.
          if(controller.signal.aborted) return
        }
      }
      } catch { /* Retry when the workspace is writable again. */ } finally {running=false}
    }
    void scan()
    const retry=()=>{void scan()}
    const timer=window.setInterval(retry,300000)
    window.addEventListener('online',retry)
    return ()=>{controller.abort();window.clearInterval(timer);window.removeEventListener('online',retry)}
  },[enabled,loaded,names,topics])
}
