import { ArrowLeft, ArrowUpRight, Graph, LinkSimple, Tag } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { useBookshelfCover } from '../bookshelf/useCover.ts'
import type { ShelfBook } from '../bookshelf/types.ts'
import { CrmMentionPassages } from '../crm/CrmMentionPassages.tsx'
import { useRepoStatus } from '../data/repo.ts'
import { markTopicAsPerson } from '../reading/store.ts'
import { PortraitControls } from '../reading/PersonSources.tsx'
import { ThinkerNotebook } from '../reading/ThinkerNotebook.tsx'
import { TopicPassages } from '../reading/TopicPassages.tsx'
import type { GraphModel } from '../reading/graphModel.ts'
import { topicHref, type CanonicalTopic } from '../reading/topics.ts'
import type { MentionPerson } from '../writing/crmMentionSearch.ts'
import type { FileRecord } from './directory.ts'
import { Portrait, Spectrum } from './Artwork.tsx'
import { FileEditor } from './Editors.tsx'
import { GraphLinks, Network, neighbors, nodeHref } from './Network.tsx'
import '../reading/personSources.css'

function Work({book}:{book:ShelfBook}) {
  const {url} = useBookshelfCover(book.coverAssetId)
  return <a className="pf-work" href={'#/bookshelf?book='+encodeURIComponent(book.id)}>
    <span style={{backgroundColor:book.design.color,color:book.design.ink}}>{url ? <img src={url} alt=""/> : <span>{book.title}</span>}</span>
    <div><strong>{book.title}</strong><small>{[book.kind,book.year,book.status].filter(Boolean).join(' · ')}</small></div>
    <ArrowUpRight size={18}/>
  </a>
}

type Props = {file:FileRecord; files:FileRecord[]; lookup:Map<string,FileRecord>; graph:GraphModel; canonical:CanonicalTopic[]
  contacts:MentionPerson[]; editTags:()=>void; back:string; open:(key:string)=>string}

export function NameFile({file,files,lookup,graph,canonical,contacts,editTags,back,open}:Props) {
  const {name,topic,contact,books,concept} = file
  const writer = useRepoStatus(s=>s.writer)
  const [network,setNetwork] = useState(false), [limit,setLimit] = useState(8)
  const [error,setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(()=>{ heading.current?.focus({preventScroll:true}) },[file.key])
  const subject = concept ?? (topic && canonical.find(t => t.readingTopicIds.includes(topic.id)))
  const connected = neighbors(file,graph).filter(node=>!node.bookId || !books.some(b=>b.id===node.bookId))
  const kinds = [file.role, file.dates, file.era !== 'Unknown' && file.era, file.life !== 'Unknown' && file.life]
  const secondary = [contact?.jobTitle !== file.role && contact?.jobTitle, ...contact?.companyNames ?? []].filter(Boolean)
  return <article className="pf-file">
    <nav className="pf-file-nav"><a href={back}><ArrowLeft size={17}/>Profiles</a>
      <div className="pf-actions">
        {contact && <a className="pf-btn" href={'#/people?person='+encodeURIComponent(contact.id)}>Open CRM <ArrowUpRight/></a>}
        {subject && <a className="pf-btn" href={topicHref(subject.id)}>{concept?'Open topic':'Source profile'} <ArrowUpRight/></a>}
      </div>
    </nav>
    <div className="pf-biography">
      <div className="pf-file-art"><Portrait file={file}/>
        {(topic || !!books.length) && <PortraitControls name={name} topic={topic}/>}
      </div>
      <div className="pf-intro">
        <Spectrum/>
        <div className="pf-meta">{kinds.filter(Boolean).join(' · ')}</div>
        <h2 ref={heading} tabIndex={-1}>{name}</h2>
        {file.description && file.description !== file.role && <p>{file.description}</p>}
        {!!secondary.length && <p>{secondary.join(' · ')}</p>}
        {file.aliases.length>0 && <details><summary>Also known as {file.aliases[0]}{file.aliases.length>1 && ' +'+(file.aliases.length-1)}</summary>{file.aliases.join(' · ')}</details>}
        <div className="pf-tags">
          {file.tags.map(tag=><span key={tag}>{tag}</span>)}
          {writer && <button onClick={editTags}><Tag size={15}/>{file.tags.length?'Edit tags':'Add tags'}</button>}
        </div>
        <div className="pf-actions">
          <button className="pf-btn pf-solid" onClick={()=>setNetwork(!network)} aria-expanded={network}><Graph/>{network?'Hide connections':'Connections · '+file.count}</button>
          <GraphLinks file={file}/>
        </div>
      </div>
    </div>
    {concept && writer && !!concept.readingTopicIds.length && <section className="pf-identity">
      <p>Is this concept a person? Keep its existing links and add a notebook and CRM matching.</p>
      <button className="pf-btn" onClick={()=>void markTopicAsPerson(concept.readingTopicIds[0]).catch(cause=>setError(cause.message))}>Mark as person</button>
      {error && <p role="alert">{error}</p>}
    </section>}
    {!concept && <FileEditor file={file} files={files} contacts={contacts} open={open}/>}
    {network && <Network file={file} graph={graph} open={open} lookup={lookup}/>}
    <div className="pf-content">
      <div>
        {!!books.length && <section><h3>On your shelf <small>{books.length}</small></h3>
          {books.map(book=><Work key={book.id} book={book}/>)}</section>}
        <section><h3>Connected files <small>{connected.length}</small></h3>
          {connected.slice(0,limit).map(node=>{
            const other = lookup.get(node.key)
            return <a className="pf-relation" key={node.key} href={other?open(other.key):nodeHref(node)}>
              {other?<Portrait file={other}/>:<LinkSimple size={18}/>}
              <div><strong>{node.title}</strong><small>{other?.role ?? (node.writingId?'Writing':node.bookId?'Book':'Source')}</small></div><ArrowUpRight size={16}/>
            </a>
          })}
          {connected.length>limit && <button className="pf-btn" onClick={()=>setLimit(limit+12)}>More connections</button>}
          {!connected.length && <p>Mentions, relationships and linked sources appear here.</p>}
        </section>
      </div>
      <div className="pf-notes">
        {topic && <ThinkerNotebook showBacklinks={false} name={topic.name} topic={topic}/>}
        {(topic || contact) && <CrmMentionPassages file={file} kind={topic?'profile':'person'} id={topic?.id ?? contact!.id}/>}
        {concept && <TopicPassages topic={concept} topics={canonical} writable={writer}/>}
        {!subject && !contact && <p>Start a notebook to add notes and relationships for {name}.</p>}
      </div>
    </div>
  </article>
}
