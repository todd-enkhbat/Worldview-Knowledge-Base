import { MentionOptions } from '../writing/MentionOptions.tsx'
import {LinkedNote,NoteInput} from './NoteMentions.tsx'
import {useEffect,useId,useRef,useState} from 'react'
import {useRepoStatus} from '../data/repo.ts'
import {saveProfileEntry,useReading} from './store.ts'
import {topicHref} from './topics.ts'
import type {NoteMention,ReadingTopic} from './types.ts'

type Draft = {mentions?:NoteMention[];kind:'note'|'connection';owner:string;body:string;target:string;edit?:{id:string;original:string}}
export function ThinkerNotebook({name,topic}:{name:string;topic?:ReadingTopic}) {
  const [scope, setScope] = useState<HTMLElement | null>(null)
  const topics=useReading(s=>s.topics), writer=useRepoStatus(s=>s.writer), list=useId()
  const [draft,setDraft]=useState<Draft|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const links=topics.flatMap(owner=>(owner.connections ?? []).filter(link=>owner.id===topic?.id || link.targetId===topic?.id).map(link=>({owner,link,target:topics.find(t=>t.id===link.targetId)})))
  const focusNote=new URLSearchParams(location.hash.split('?')[1]).get('note')
  const backlinks=topics.flatMap(owner=>(owner.profileNotes??[]).filter(note=>owner.id!==topic?.id && topic && note.mentions?.some(m=>m.targetId===topic.id)).map(note=>({owner,note}))).sort((a,b)=>Number(b.note.id===focusNote)-Number(a.note.id===focusNote))
  const selectedNote=useRef<HTMLElement>(null)
  useEffect(()=>{if(focusNote) selectedNote.current?.scrollIntoView({block:'nearest'})},[focusNote,topic?.id,topics])
  function start(next:Draft){setError('');setDraft(next)}
  async function save(remove=false){
    if(!draft || busy) return
    setBusy(true);setError('')
    try{
      await saveProfileEntry(draft.owner,{body:remove?'':draft.body,target:draft.kind==='connection'?draft.target:undefined,edit:draft.edit,mentions:remove?[]:draft.mentions})
      setDraft(null)
    }catch(e){setError(e instanceof Error?e.message:String(e))}finally{setBusy(false)}
  }
  return <section ref={setScope} className="thinker-notebook" aria-label="Profile notebook">
    <MentionOptions scope={scope} />
    {!!backlinks.length && <section aria-label="Mentioned in profile notes"><h3>Mentioned in profile notes</h3>{backlinks.map(({owner,note})=><article key={note.id} ref={note.id===focusNote?selectedNote:undefined} className={note.id===focusNote?'is-linked-note':undefined}><a href={topicHref(owner.id)+'&note='+encodeURIComponent(note.id)}>{owner.name}’s note</a><p><LinkedNote {...note} noteId={note.id}/></p></article>)}</section>}
    <header><h3>My notes</h3><button disabled={!writer || !!draft} onClick={()=>start({kind:'note',owner:name,body:'',target:''})}>Add note</button></header>
    {topic?.profileNotes?.map(note=><article key={note.id} ref={note.id===focusNote?selectedNote:undefined} className={note.id===focusNote?'is-linked-note':undefined}><p><LinkedNote {...note} noteId={note.id}/></p><button disabled={!writer || !!draft} onClick={()=>start({kind:'note',owner:name,body:note.body,mentions:note.mentions,target:'',edit:{id:note.id,original:note.body}})}>Edit note</button></article>)}
    {draft?.kind==='note' && editor()}
    <header><h3>Relationships</h3><button disabled={!writer || !!draft} onClick={()=>start({kind:'connection',owner:name,body:'',target:''})}>Add relationship</button></header>
    {links.map(({owner,link,target})=>target && <article key={link.id}><strong><a href={topicHref(owner.id===topic?.id?target.id:owner.id)}>{owner.id===topic?.id?target.name:owner.name}</a></strong><p>{link.body}</p><button disabled={!writer || !!draft} onClick={()=>start({kind:'connection',owner:owner.name,target:target.name,body:link.body,edit:{id:link.id,original:link.body}})}>Edit relationship</button></article>)}
    {draft?.kind==='connection' && editor()}
  </section>
  function editor(){
    if(!draft)return null
    return <form onSubmit={e=>{e.preventDefault();void save()}}>
      {draft.kind==='connection' && !draft.edit && <label>Person or character<input autoFocus list={list} required maxLength={160} value={draft.target} placeholder="Find or create a profile" onChange={e=>setDraft({...draft,target:e.target.value})}/><datalist id={list}>{topics.filter(t=>t.thinker && t.id!==topic?.id).map(t=><option key={t.id} value={t.name}/>)}</datalist></label>}
      {draft.kind==='note'?<NoteInput body={draft.body} mentions={draft.mentions??[]} change={(body,mentions)=>setDraft({...draft,body,mentions})}/>:<label>How are they connected?<textarea autoFocus={!!draft.edit} required maxLength={16000} rows={4} value={draft.body} onChange={e=>setDraft({...draft,body:e.target.value})}/></label>}
      {error && <p role="alert">{error}</p>}
      <div><button disabled={!writer || busy || !draft.body.trim() || draft.kind==='connection'&&!draft.target.trim()}>Save {draft.kind==='note'?'note':'relationship'}</button>
      <button type="button" disabled={busy} onClick={()=>setDraft(null)}>Cancel</button>
      {draft.edit && <button type="button" disabled={!writer || busy} onClick={()=>void save(true)}>Remove {draft.kind==='note'?'note':'relationship'}</button>}</div>
    </form>
  }
}
