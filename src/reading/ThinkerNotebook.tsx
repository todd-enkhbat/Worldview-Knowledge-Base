import { readWritingFile, uploadWritingFile } from '../writing/media.ts'
import { useWritingMediaUrl } from '../writing/WritingMediaView.tsx'
import { getWorldGeneration } from '../data/repo.ts'
import type {ProfileAttachment} from './types.ts'
import { MentionOptions } from '../writing/MentionOptions.tsx'
import {LinkedNote,NoteInput} from './NoteMentions.tsx'
import {useEffect,useId,useRef,useState} from 'react'
import {useRepoStatus} from '../data/repo.ts'
import {saveProfileEntry,useReading} from './store.ts'
import {topicHref} from './topics.ts'
import type {NoteMention,ReadingTopic} from './types.ts'

type Draft = {attachments?:ProfileAttachment[];mentions?:NoteMention[];kind:'note'|'connection';owner:string;body:string;target:string;edit?:{id:string;original:string;originalAssets?:string[]}}
export function ThinkerNotebook({name,topic,showBacklinks=true}:{name:string;topic?:ReadingTopic;showBacklinks?:boolean}) {
  const [scope, setScope] = useState<HTMLElement | null>(null)
  const topics=useReading(s=>s.topics), writer=useRepoStatus(s=>s.writer), list=useId()
  const [draft,setDraft]=useState<Draft|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const links=topics.flatMap(owner=>(owner.connections ?? []).filter(link=>owner.id===topic?.id || link.targetId===topic?.id).map(link=>({owner,link,target:topics.find(t=>t.id===link.targetId)})))
  const focusNote=new URLSearchParams(location.hash.split('?')[1]).get('note')
  const backlinks=topics.flatMap(owner=>(owner.profileNotes??[]).filter(note=>owner.id!==topic?.id && topic && note.mentions?.some(m=>m.targetId===topic.id)).map(note=>({owner,note}))).sort((a,b)=>Number(b.note.id===focusNote)-Number(a.note.id===focusNote))
  const selectedNote=useRef<HTMLElement>(null)
  useEffect(()=>{if(focusNote) selectedNote.current?.scrollIntoView({block:'nearest'})},[focusNote,topic?.id,topics])
  const picker = useRef<HTMLInputElement>(null)
  async function attach(files:File[]) {
    if (!draft || busy || !files.length) return
    const generation = getWorldGeneration()
    setBusy(true); setError('')
    try {
      const added:ProfileAttachment[] = []
      for (const file of files) added.push(await uploadWritingFile(file,{generation}))
      setDraft(current => current && ({...current,attachments:[...new Map([...(current.attachments ?? []),...added].map(a=>[a.assetId,a])).values()]}))
    } catch (e) {setError(e instanceof Error ? e.message : String(e))}
    finally {setBusy(false)}
  }
  function start(next:Draft){setError('');setDraft(next)}
  async function save(remove=false){
    if(!draft || busy) return
    setBusy(true);setError('')
    try{
      await saveProfileEntry(draft.owner,{body:remove?'':draft.body,target:draft.kind==='connection'?draft.target:undefined,edit:draft.edit,attachments:remove?[]:draft.attachments,mentions:remove?[]:draft.mentions})
      setDraft(null)
    }catch(e){setError(e instanceof Error?e.message:String(e))}finally{setBusy(false)}
  }
  return <section ref={setScope} className="thinker-notebook" aria-label="Profile notebook">
    <MentionOptions scope={scope} />
    {showBacklinks && !!backlinks.length && <section aria-label="Mentioned in profile notes"><h3>Mentioned in profile notes</h3>{backlinks.map(({owner,note})=><article key={note.id} ref={note.id===focusNote?selectedNote:undefined} className={note.id===focusNote?'is-linked-note':undefined}><a href={topicHref(owner.id)+'&note='+encodeURIComponent(note.id)}>{owner.name}’s note</a><p><LinkedNote {...note} noteId={note.id}/></p></article>)}</section>}
    <header><h3>My notes</h3><button disabled={!writer || !!draft} onClick={()=>start({kind:'note',owner:name,body:'',target:''})}>Add note</button></header>
    {topic?.profileNotes?.map(note=><article key={note.id} ref={note.id===focusNote?selectedNote:undefined} className={note.id===focusNote?'is-linked-note':undefined}><p><LinkedNote {...note} noteId={note.id}/></p>{note.attachments?.map(file=><ProfileFile key={file.assetId} file={file}/>)}<button disabled={!writer || !!draft} onClick={()=>start({kind:'note',owner:name,body:note.body,mentions:note.mentions,attachments:note.attachments,target:'',edit:{id:note.id,original:note.body,originalAssets:note.attachments?.map(a=>a.assetId) ?? []}})}>Edit note</button></article>)}
    {draft?.kind==='note' && editor()}
    <header><h3>Relationships</h3><button disabled={!writer || !!draft} onClick={()=>start({kind:'connection',owner:name,body:'',target:''})}>Add relationship</button></header>
    {links.map(({owner,link,target})=>target && <article key={link.id}><strong><a href={topicHref(owner.id===topic?.id?target.id:owner.id)}>{owner.id===topic?.id?target.name:owner.name}</a></strong><p>{link.body}</p><button disabled={!writer || !!draft} onClick={()=>start({kind:'connection',owner:owner.name,target:target.name,body:link.body,edit:{id:link.id,original:link.body}})}>Edit relationship</button></article>)}
    {draft?.kind==='connection' && editor()}
  </section>
  function editor(){
    if(!draft)return null
    return <form onPaste={e=>{const files=Array.from(e.clipboardData.files);if(draft.kind==='note' && files.length){e.preventDefault();void attach(files)}}} onDragOver={e=>{if(draft.kind==='note' && e.dataTransfer.types.includes('Files'))e.preventDefault()}} onDrop={e=>{if(draft.kind==='note' && e.dataTransfer.files.length){e.preventDefault();void attach(Array.from(e.dataTransfer.files))}}} onSubmit={e=>{e.preventDefault();void save()}}>
      {draft.kind==='connection' && !draft.edit && <label>Person or character<input autoFocus list={list} required maxLength={160} value={draft.target} placeholder="Find or create a profile" onChange={e=>setDraft({...draft,target:e.target.value})}/><datalist id={list}>{topics.filter(t=>t.thinker && t.id!==topic?.id).map(t=><option key={t.id} value={t.name}/>)}</datalist></label>}
      {draft.kind==='note'?<NoteInput body={draft.body} mentions={draft.mentions??[]} change={(body,mentions)=>setDraft({...draft,body,mentions})}/>:<label>How are they connected?<textarea autoFocus={!!draft.edit} required maxLength={16000} rows={4} value={draft.body} onChange={e=>setDraft({...draft,body:e.target.value})}/></label>}
      {draft.kind==='note' && <><input ref={picker} hidden multiple type="file" onChange={e=>{void attach(Array.from(e.target.files ?? []));e.target.value=''}}/><button type="button" disabled={busy || !writer} onClick={()=>picker.current?.click()}>{busy?'Saving…':'Attach photos or files'}</button>{draft.attachments?.map(file=><div key={file.assetId}><span>{file.name}</span><button type="button" disabled={busy} aria-label={'Remove '+file.name} onClick={()=>setDraft({...draft,attachments:draft.attachments?.filter(a=>a.assetId!==file.assetId)})}>Remove</button></div>)}</>}
      {error && <p role="alert">{error}</p>}
      <div><button disabled={!writer || busy || (!draft.body.trim() && !draft.attachments?.length) || draft.kind==='connection'&&!draft.target.trim()}>Save {draft.kind==='note'?'note':'relationship'}</button>
      <button type="button" disabled={busy} onClick={()=>setDraft(null)}>Cancel</button>
      {draft.edit && <button type="button" disabled={!writer || busy} onClick={()=>void save(true)}>Remove {draft.kind==='note'?'note':'relationship'}</button>}</div>
    </form>
  }
}

function ProfileFile({file}:{file:ProfileAttachment}) {
  const preview = useWritingMediaUrl(/^image\/(png|jpeg|webp|gif|avif)$/.test(file.mime) ? file.assetId : null)
  const [error,setError] = useState('')
  async function download() {
    try {
      const {blob} = await readWritingFile(file.assetId)
      const url = URL.createObjectURL(blob), link = document.createElement('a')
      link.href=url;link.download=file.name;link.click()
      setTimeout(()=>URL.revokeObjectURL(url),10000)
      setError('')
    } catch(e) {setError(e instanceof Error ? e.message : String(e))}
  }
  return <div className="profile-attachment">{preview.url && <img src={preview.url} alt={file.name} loading="lazy"/>}<button type="button" onClick={()=>void download()}>Download {file.name}</button>{(error || preview.error) && <small role="alert">{error || preview.error}</small>}</div>
}
