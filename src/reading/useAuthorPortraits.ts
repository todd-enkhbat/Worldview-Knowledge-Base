import {useEffect,useMemo} from 'react'
import {useBookshelf} from '../bookshelf/store.ts'
import {useKnowledge} from '../knowledge/index.ts'
import {getStore,getWorldGeneration,isRepoReady} from '../data/repo.ts'
import {parseVaultMetadata} from '../knowledge/vault.ts'
import {saveThinkerPortrait,useReading} from './store.ts'
import {thinkerPortrait} from './thinkerPortraits.ts'

export function useAuthorPortraits(enabled:boolean) {
  const books=useBookshelf(s=>s.books), topics=useReading(s=>s.topics), loaded=useReading(s=>s.loaded)
  const sources=useKnowledge(s=>s.sources), versions=useKnowledge(s=>s.versions)
  const names=useMemo(()=>{
    const all=new Set(books.filter(b=>!b.archivedAt).flatMap(b=>b.authors))
    for(const t of topics) if(t.thinker) all.add(t.name)
    const current=new Map(versions.map(v=>[v.id,v]))
    for(const s of sources) {
      const version=current.get(s.currentVersionId)
      if(s.deleted || s.excluded || !(s.kind==='obsidian' || s.externalId.startsWith('obsidian-vault:') || /\.(md|markdown)$/i.test(version?.originalName ?? ''))) continue
      const note=parseVaultMetadata(version?.text ?? '')
      for(const key of ['author','authors','philosopher','philosophers','thinkers']) {
        const value=note.properties[key]
        for(const entry of Array.isArray(value)?value:[value]) if(typeof entry==='string') all.add(entry.replace(/^\[+|\]+$/g,'').split('|')[0].trim())
      }
      for(const link of note.links) if(/^\p{Lu}[\p{L}.'’-]+(?: (?:de|van|von|du|da|del|la|di|der|\p{Lu}[\p{L}.'’-]+)){1,6}$/u.test(link.target)) all.add(link.target)
    }
    const skip=new Set(topics.filter(t=>t.portrait || t.skipPortraitLookup).flatMap(t=>[t.name,...t.aliases??[]]).map(n=>n.toLowerCase()))
    return [...all].filter(n=>n.trim() && n.length<=200 && !skip.has(n.toLowerCase()) && !thinkerPortrait(n))
  },[books,topics,sources,versions])
  useEffect(()=>{
    if(!enabled || !loaded || !isRepoReady()) return
    const controller=new AbortController(),store=getStore(),generation=getWorldGeneration()
    let running=false
    async function scan(){
      if(running) return
      running=true
      try {
      for(const name of names) {
        if(controller.signal.aborted) return
        const cacheKey='author-portrait-retry:'+name.normalize('NFKC').toLowerCase()
        if(Number(sessionStorage.getItem(cacheKey))>Date.now()) continue
        try {
          const response=await fetch('/api/study/thinker-portrait',{method:'POST',headers:{'content-type':'application/json','x-wv-client':'reading'},body:JSON.stringify({name}),signal:controller.signal})
          if(!response.ok) throw Error()
          const match=await response.json()
          if(controller.signal.aborted || !isRepoReady() || store!==getStore() || generation!==getWorldGeneration()) return
          if(match) await saveThinkerPortrait(name,match.portrait,match.source)
          else sessionStorage.setItem(cacheKey,String(Date.now()+86400000))
        } catch {
          // Navigation can interrupt an in-flight lookup. The next scan retries it.
          if(controller.signal.aborted) return
        }
      }
      } finally {running=false}
    }
    void scan()
    const retry=()=>{void scan()}
    const timer=window.setInterval(retry,300000)
    window.addEventListener('online',retry)
    return ()=>{controller.abort();window.clearInterval(timer);window.removeEventListener('online',retry)}
  },[enabled,loaded,names])
}
