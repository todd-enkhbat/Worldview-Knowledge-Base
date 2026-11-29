import {useId,useState} from 'react'
import {useRepoStatus} from '../data/repo.ts'
import {saveProfileEntry,useReading} from './store.ts'
import {topicHref} from './topics.ts'
import type {ReadingTopic} from './types.ts'

type Draft = {kind:'note'|'connection';owner:string;body:string;target:string;edit?:{id:string;original:string}}
export function ThinkerNotebook({name,topic}:{name:string;topic?:ReadingTopic}) {
  const topics=useReading(s=>s.topics), writer=useRepoStatus(s=>s.writer), list=useId()
  const [draft,setDraft]=useState<Draft|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const links=topics.flatMap(owner=>(owner.connections ?? []).filter(link=>owner.id===topic?.id || link.targetId===topic?.id).map(link=>({owner,link,target:topics.find(t=>t.id===link.targetId)})))
  function start(next:Draft){setError('');setDraft(next)}
  async function save(remove=false){
    if(!draft || busy) return
    setBusy(true);setError('')
    try{
      await saveProfileEntry(draft.owner,{body:remove?'':draft.body,target:draft.kind==='connection'?draft.target:undefined,edit:draft.edit})
      setDraft(null)
    }catch(e){setError(e instanceof Error?e.message:String(e))}finally{setBusy(false)}
  }
  return <section className="thinker-notebook" aria-label="Profile notebook">
    <header><h3>My notes</h3><button disabled={!writer || !!draft} onClick={()=>start({kind:'note',owner:name,body:'',target:''})}>Add note</button></header>
    {topic?.profileNotes?.map(note=><article key={note.id}><p>{note.body}</p><button disabled={!writer || !!draft} onClick={()=>start({kind:'note',owner:name,body:note.body,target:'',edit:{id:note.id,original:note.body}})}>Edit note</button></article>)}
    {draft?.kind==='note' && editor()}
    <header><h3>Relationships</h3><button disabled={!writer || !!draft} onClick={()=>start({kind:'connection',owner:name,body:'',target:''})}>Add relationship</button></header>
    {links.map(({owner,link,target})=>target && <article key={link.id}><strong><a href={topicHref(owner.id===topic?.id?target.id:owner.id)}>{owner.id===topic?.id?target.name:owner.name}</a></strong><p>{link.body}</p><button disabled={!writer || !!draft} onClick={()=>start({kind:'connection',owner:owner.name,target:target.name,body:link.body,edit:{id:link.id,original:link.body}})}>Edit relationship</button></article>)}
    {draft?.kind==='connection' && editor()}
  </section>
  function editor(){
    if(!draft)return null
    return <form onSubmit={e=>{e.preventDefault();void save()}}>
      {draft.kind==='connection' && !draft.edit && <label>Person or thinker<input autoFocus list={list} required maxLength={160} value={draft.target} placeholder="Find or create a profile" onChange={e=>setDraft({...draft,target:e.target.value})}/><datalist id={list}>{topics.filter(t=>t.thinker && t.id!==topic?.id).map(t=><option key={t.id} value={t.name}/>)}</datalist></label>}
      <label>{draft.kind==='note'?'Note':'How are they connected?'}<textarea autoFocus={draft.kind==='note'||!!draft.edit} required maxLength={16000} rows={4} value={draft.body} onChange={e=>setDraft({...draft,body:e.target.value})}/></label>
      {error && <p role="alert">{error}</p>}
      <div><button disabled={!writer || busy || !draft.body.trim() || draft.kind==='connection'&&!draft.target.trim()}>Save {draft.kind==='note'?'note':'relationship'}</button>
      <button type="button" disabled={busy} onClick={()=>setDraft(null)}>Cancel</button>
      {draft.edit && <button type="button" disabled={!writer || busy} onClick={()=>void save(true)}>Remove {draft.kind==='note'?'note':'relationship'}</button>}</div>
    </form>
  }
}
