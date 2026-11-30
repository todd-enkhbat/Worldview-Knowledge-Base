import {useMemo,useState} from 'react'
import {useBookshelf} from '../bookshelf/store.ts'
import {conceptReferences} from './conceptReferences.ts'
import {usePersonalLibrary} from './personalLibrary.ts'
import {useReading} from './store.ts'
import {resolveTopics,topicHref} from './topics.ts'
import type {GraphEdge,GraphModel,GraphNode} from './graphModel.ts'

export function ThinkerGraphDetails({node,model,edges,onSelect}:{node:GraphNode;model:GraphModel;edges:GraphEdge[];onSelect:(key:string)=>void}) {
  const {sources,writings}=usePersonalLibrary(), reading=useReading(), books=useBookshelf(s=>s.books)
  const [limit,setLimit]=useState(5)
  const excerpts=useMemo(()=>{
    const topics=resolveTopics(sources,reading.topics,reading.items),topic=topics.find(t=>t.id===node.endpoint?.id)
    if(!topic)return []
    const references=conceptReferences(topic,topics,{docs:writings,books,quotes:[],sources,nodes:new Map(),versions:[],reading:{items:reading.items,notes:[],highlights:[]}})
    return references.flatMap(ref=>ref.excerpts.filter(p=>p.relation==='Profile mention').map(p=>({href:p.href,text:p.text,title:ref.detail==='Writing Studio'?ref.title:ref.detail.replace(/^Reading note · /,'')})))
  },[sources,writings,reading.topics,reading.items,books,node.endpoint])
  const links=edges.filter(e=>e.relationship)
  const passages=[...excerpts,...edges.filter(e=>e.to===node.key && e.profileNote).map(e=>({...e.profileNote!,title:model.byKey.get(e.from)!.title+'’s note'}))]
  return <div className="graph-thinker-details">
    {links.length>0 && <section aria-label="Thinker relationships"><h4>Relationships</h4>{links.map(edge=>{
      const other=model.byKey.get(edge.from===node.key?edge.to:edge.from)!
      return <div key={edge.id} className="graph-relationship-row"><button onClick={()=>onSelect(other.key)} aria-label={'Explore '+other.title+'’s connections'}><strong>{other.title}</strong><span>{edge.relationship}</span></button><a href={topicHref(other.endpoint!.id)} aria-label={'Open '+other.title+'’s profile'}>Profile ↗</a></div>
    })}</section>}
    {passages.length>0 && <section aria-label="Mentioned passages"><h4>Mentioned passages</h4>{passages.slice(0,limit).map(p=><a key={p.href} href={p.href}><small>{p.title}</small><span>{p.text}</span></a>)}
      {passages.length>limit && <button onClick={()=>setLimit(limit+5)}>Show more passages</button>}</section>}
  </div>
}
