import { ArrowUpRight } from '@phosphor-icons/react'
import { useMemo } from 'react'
import { useBookshelf } from '../bookshelf/store.ts'
import { CrmAvatar } from '../crm/CrmControls.tsx'
import { usePersonalLibrary } from '../reading/personalLibrary.ts'
import { useReading } from '../reading/store.ts'
import { thinkerPortrait } from '../reading/thinkerPortraits.ts'
import { writingReferenceStructure } from '../writing/concepts.ts'
import { profileHref, type Identity } from './identity.ts'
import { useIdentities } from './useIdentities.ts'

export function TodayProfiles() {
  const {writings} = usePersonalLibrary()
  const topics = useReading(s=>s.topics), books = useBookshelf(s=>s.books)
  // Do not scan the whole archive or load the contact roster on a blank Today page.
  const recent = useMemo(()=>{
    const refs = new Map<string,string>()
    for (const doc of [...writings].sort((a,b)=>b.updatedAt-a.updatedAt).slice(0,12)) {
      for (const {node} of writingReferenceStructure(doc.content).atoms) {
        const key = node.type==='crmMention' ? 'crm:'+node.attrs?.personId :
          node.type==='writingTopicLink' && node.attrs?.thinker ? 'topic:'+node.attrs.topicId : ''
        if (key && !refs.has(key)) refs.set(key,doc.chapter || doc.title || 'Untitled writing')
      }
      if (refs.size>=12) break
    }
    return refs
  },[writings])
  const {index} = useIdentities(topics,books,[...recent.keys()].some(key=>key.startsWith('crm:')))
  const people = new Map<Identity,string>()
  for (const [key,title] of recent) {
    const file = index.byKey.get(key)
    if (file && !people.has(file)) people.set(file,title)
    if (people.size===8) break
  }
  if (!people.size) return null
  return <section className="today-profiles" aria-label="Recently mentioned people">
    <div className="knowledge-section-title"><h2>Recently mentioned</h2>
      <a href="#/profiles">Profiles <ArrowUpRight size={14}/></a>
    </div>
    <ul>{[...people].map(([person,title])=>{
      const image = person.topic?.portrait || ((person.topic || person.books.length) && !person.topic?.skipPortraitLookup && thinkerPortrait(person.name,person.topic?.wikidataId)?.image)
      return <li key={person.key}><a href={profileHref(person.key)} title={person.name+' · '+title}>
        {image?<img src={image} alt=""/>:<CrmAvatar name={person.name} size={56} assetId={person.contact?.avatarAssetId}/>}
        <span><strong>{person.name}</strong><small>{title}</small></span>
      </a></li>
    })}</ul>
  </section>
}
