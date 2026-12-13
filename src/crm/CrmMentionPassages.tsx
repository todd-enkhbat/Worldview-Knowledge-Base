import '../writing/mentionOptions.css'
import { useMemo } from 'react'
import { usePersonalLibrary } from '../reading/personalLibrary.ts'
import { useReading } from '../reading/store.ts'
import { topicHref } from '../reading/topics.ts'
import { useBookshelf } from '../bookshelf/store.ts'
import type { Identity } from '../profiles/identity.ts'
import { mentionExcerpts } from '../profiles/mentions.ts'
import { useIdentities } from '../profiles/useIdentities.ts'

type Props = { id:string; kind:'person'|'company'|'profile'; file?: Identity }

export function CrmMentionPassages({id,kind,file}:Props) {
  const {writings} = usePersonalLibrary()
  const topics=useReading(s=>s.topics),books=useBookshelf(s=>s.books)
  const {index} = useIdentities(topics, books, !file && kind!=='company')
  const person = file ?? index.byKey.get((kind==='profile'?'topic:':'crm:')+id)
  const topic = kind==='company' ? undefined : person?.topic
  const contact = kind==='person' ? id : kind==='profile' ? person?.contact?.id : undefined
  const target = useMemo(()=>({
    company:kind==='company'?id:undefined,contact,
    topics:topic ? [topic.id,...topic.previousIds ?? []] : [],
  }),[topic,contact,kind,id])
  const notes = useMemo(()=>topics.flatMap(owner=>(owner.profileNotes ?? [])
    .filter(n=>n.mentions?.some(m=>m.crmId ? m.crmId===target.contact : !!m.targetId && target.topics.includes(m.targetId)))
    .map(note=>({note,owner}))),[topics,target])
  const passages = useMemo(()=>mentionExcerpts(writings,books,target),[writings,books,target])
  return <section aria-label={kind==='company'?'Company mentions':'Person mentions'}>
    <h3>Mentioned passages</h3>
    {notes.map(({owner,note})=><a key={note.id} className="mention-passage" href={topicHref(owner.id)+'&note='+encodeURIComponent(note.id)}>
      <small>{owner.name}’s note</small><span>{note.body}</span></a>)}
    {passages.map(({href,title,parts})=><article className="mention-passage" key={href}>
      <small><a href={href}>{title}</a></small>
      <span>{parts.map(part=>typeof part==='string' ? part : <a key={part.href} href={part.href}><strong>{part.name}</strong></a>)}</span>
    </article>)}
    {!passages.length && !notes.length && <p>No saved notes mention this {kind} yet.</p>}
  </section>
}
