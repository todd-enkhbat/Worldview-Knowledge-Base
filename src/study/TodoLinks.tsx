import {useEffect, useId, useState, type ComponentPropsWithRef} from 'react'

export type Mention = {label:string; kind:string; href:string}
export type MentionQuery = {workspaceToken:string; query:string; topicsOnly:boolean}
export type MentionSearch = (input:MentionQuery)=>Promise<Mention[]>
export const localMentionSearch:MentionSearch = async input => {
  const r = await fetch('/api/todos/mentions',{method:'POST',headers:{'content-type':'application/json','x-wv-client':'enki-todo'},body:JSON.stringify(input)})
  if (!r.ok) throw Error('Search unavailable')
  return r.json()
}
export function TaskInput({search,token,onText,value,onKeyDown,...props}:Omit<ComponentPropsWithRef<'textarea'>,'onChange'|'value'> & {value:string;onText:(s:string)=>void;token?:string;search:MentionSearch}) {
  const [caret,setCaret]=useState<number|null>(null)
  const [results,setResults]=useState<Mention[]>([])
  const [status,setStatus]=useState('')
  const [active,setActive]=useState(0)
  const id=useId()
  const match=caret===null?null:value.slice(Math.max(0,caret-103),caret).match(/(?:^|\s)(@@?)([^@\n[\]]{1,100})$/)
  const query=match?.[2].trim(), topicsOnly=match?.[1]==='@@'
  useEffect(()=>{
    let current=true
    setResults([]);setActive(0);setStatus('')
    if (!query || !token) return
    const timer=setTimeout(()=>{void search({workspaceToken:token,query,topicsOnly}).then(rows=>{
      if(current){setResults(rows);setStatus(rows.length?'':'No matching records')}
    }).catch(()=>{if(current)setStatus('Mention search unavailable')})},60)
    return ()=>{current=false;clearTimeout(timer)}
  },[query,topicsOnly,token,search])
  function choose(item:Mention, field:HTMLTextAreaElement) {
    if (!match || caret===null) return
    const start=caret-match[1].length-match[2].length
    const link='['+item.label.replace(/[[\]\n]/g,' ')+']('+item.href.replace(/\)/g,'%29')+') '
    const next=value.slice(0,start)+link+value.slice(caret)
    if(next.length>4000){setStatus('Shorten the task to insert this mention');return}
    onText(next);setCaret(null);field.focus()
    requestAnimationFrame(()=>field.setSelectionRange(start+link.length,start+link.length))
  }
  return <div className="enki-task-input"><textarea {...props} value={value} aria-controls={results.length?id:undefined}
    aria-activedescendant={results.length?id+'-'+active:undefined}
    onChange={e=>{onText(e.target.value);setCaret(e.target.selectionStart)}} onClick={e=>setCaret(e.currentTarget.selectionStart)}
    onBlur={()=>setCaret(null)} onKeyDown={e=>{
      if(!e.nativeEvent.isComposing && results.length && ['ArrowDown','ArrowUp','Enter'].includes(e.key) && !e.shiftKey){
        e.preventDefault()
        if(e.key==='Enter')choose(results[active],e.currentTarget)
        else setActive(i=>(i+(e.key==='ArrowDown'?1:-1)+results.length)%results.length)
      }else if(match && e.key==='Escape'){e.preventDefault();setCaret(null)}
      else onKeyDown?.(e)
    }}/>
    {match && results.length>0 && <div role="listbox" aria-label="Matching records" id={id}>{results.map((r,i)=><button type="button" tabIndex={-1} role="option" id={id+'-'+i} aria-selected={active===i} key={r.href}
      onMouseDown={e=>e.preventDefault()} onClick={e=>choose(r,e.currentTarget.closest('.enki-task-input')!.querySelector('textarea')!)}>{r.label} <small>{r.kind}</small></button>)}</div>}
    {match && status && <small role="status">{status}</small>}</div>
}

export function taskParts(text:string) {
  const parts:{text:string;href?:string}[]=[]
  let end=0
  for(const m of text.matchAll(/\[([^\]\n]+)\]\((#\/[\w-]+\?[^\s)]+|https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>]+)/gi)){
    const href=m[2]??m[3].replace(/[.,;!]+$/,'')
    if(m.index>end)parts.push({text:text.slice(end,m.index)})
    parts.push({text:m[1]??href,href:href.startsWith('#/') && location.protocol==='chrome-extension:'?'http://127.0.0.1:5173/'+href:href})
    end=m.index+(m[2]?m[0].length:href.length)
  }
  if(end<text.length)parts.push({text:text.slice(end)})
  return parts
}
