import { buildNameIndex, nameChoices, type Choice } from '../profiles/mentionIndex.ts'
import { useCrmQuery } from '../crm/client.ts'
import { mentionName, type MentionPerson } from '../writing/crmMentionSearch.ts'
import { crmMentionHref } from '../writing/crmMentionModel.ts'
import {useId,useMemo,useRef,useState} from 'react'
import {useBookshelf} from '../bookshelf/store.ts'
import {useReading} from './store.ts'
import {topicHref} from './topics.ts'
import type {NoteMention} from './types.ts'

export function LinkedNote({body,mentions=[],noteId}:{body:string;mentions?:NoteMention[];noteId:string}) {
  const parts=[]
  let offset=0
  for(const m of mentions){
    if(!(m.targetId || m.crmId) || m.start<offset || body.slice(m.start,m.end)!==m.name) continue
    parts.push(body.slice(offset,m.start),m.crmId ?
      <a className="profile-mention" data-crm-person={m.crmId} key={m.start} href={crmMentionHref(m.crmId)}>{m.name}</a> :
      <a className="profile-mention" data-writing-thinker={m.targetId} key={m.start} href={topicHref(m.targetId!)+'&note='+encodeURIComponent(noteId)}>{m.name}</a>)
    offset=m.end
  }
  return <>{parts}{body.slice(offset)}</>
}

export function NoteInput({body,mentions,change}:{body:string;mentions:NoteMention[];change:(body:string,mentions:NoteMention[])=>void}){
  const input=useRef<HTMLTextAreaElement>(null),id=useId()
  const [caret,setCaret]=useState(-1),[active,setActive]=useState(0)
  const topics=useReading(s=>s.topics),books=useBookshelf(s=>s.books)
  const {data} = useCrmQuery('mention-people',{rows:[] as MentionPerson[]})
  const index = useMemo(()=>buildNameIndex(topics,books,data.rows),[topics,books,data.rows])
  const match=caret>=0 && /(?:^|\s)(@@?)([\p{L}\p{N} .’'-]{0,80})$/u.exec(body.slice(0,caret))
  const hits = match ? nameChoices(index,match[2],match[1]==='@@') : []
  function replace(start:number,end:number,value:string,mention?:NoteMention){
    const delta=value.length-end+start
    const kept=mentions.flatMap(m=>m.end<=start?[m]:m.start>=end?[{...m,start:m.start+delta,end:m.end+delta}]:[])
    change(body.slice(0,start)+value+body.slice(end),mention?[...kept,mention].sort((a,b)=>a.start-b.start):kept)
  }
  function choose(choice:Choice){
    if(!match)return
    const name = mentionName(choice)
    const start=caret-match[1].length-match[2].length, next=start+name.length+1
    const file = choice.file
    const contact = file?.contact && (match[1]==='@' || (!file.topic && !file.books.length))
    const target = contact ? {crmId:file.contact!.id} : {targetId:file?.topic?.id}
    replace(start,caret,name+' ',{start,end:start+name.length,name,...target})
    setCaret(-1);setActive(0)
    requestAnimationFrame(()=>{input.current?.focus();input.current?.setSelectionRange(next,next)})
  }
  return <><label>Note<textarea ref={input} autoFocus maxLength={16000} rows={4} value={body}
    aria-autocomplete="list" aria-controls={hits.length?id:undefined} aria-activedescendant={hits.length?id+Math.min(active,hits.length-1):undefined}
    onBlur={()=>setCaret(-1)} onSelect={e=>setCaret(e.currentTarget.selectionStart===e.currentTarget.selectionEnd?e.currentTarget.selectionEnd:-1)}
    onChange={e=>{
      const next=e.target.value
      let start=0,end=body.length,newEnd=next.length
      while(start<end && start<newEnd && body[start]===next[start])start++
      while(end>start && newEnd>start && body[end-1]===next[newEnd-1]){end--;newEnd--}
      replace(start,end,next.slice(start,newEnd));setCaret(e.target.selectionEnd);setActive(0)
    }} onKeyDown={e=>{
      if(!hits.length || e.nativeEvent.isComposing)return
      if(e.key==='Escape'){e.preventDefault();setCaret(-1)}
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setActive((active+(e.key==='ArrowDown'?1:-1)+hits.length)%hits.length)}
      if(e.key==='Enter'){e.preventDefault();choose(hits[Math.min(active,hits.length-1)])}
    }}/></label>
    {!!hits.length && <div className="note-thinkers" role="listbox" id={id} aria-label="Authors, thinkers and characters">{hits.map((n,i)=><button type="button" role="option" id={id+i} aria-selected={i===active} key={n.id} onMouseDown={e=>e.preventDefault()} onClick={()=>choose(n)}>{mentionName(n)} <small>{n.jobTitle}</small></button>)}</div>}
  </>
}
