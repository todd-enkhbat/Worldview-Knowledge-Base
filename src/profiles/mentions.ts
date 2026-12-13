import type { ShelfBook } from '../bookshelf/types.ts'
import { writingReferenceStructure } from '../writing/concepts.ts'
import type { WritingDocument } from '../writing/types.ts'

type Link = { href:string; name:string }
type Excerpt = { title:string; parts:(string|Link)[]; href:string }

/** One paragraph per result. Every occurrence retains its own exact passage link. */
export function mentionExcerpts(docs:WritingDocument[], books:ShelfBook[], target:{
  company?:string; contact?:string; topics:string[]
}): Excerpt[] {
  const editions = new Map(books.map(b=>[b.id,b]))
  const isTarget = (kind:string, id:string) => kind==='company' ? id===target.company
    : kind==='person' ? id===target.contact : kind==='topic' && target.topics.includes(id)
  const result:Excerpt[] = []
  for (const doc of [...docs].sort((a,b)=>b.updatedAt-a.updatedAt)) {
    const book = doc.bookEditionId ? editions.get(doc.bookEditionId) : undefined
    if (doc.archivedAt || book?.archivedAt) continue
    const source = (book ? '#/bookshelf?book='+encodeURIComponent(book.id)+'&note=' : '#/write?doc=')+encodeURIComponent(doc.id)
    const title = [book?.title,doc.chapter || doc.title || 'Untitled writing'].filter(Boolean).join(' · ')
    const {blocks,atoms,connected} = writingReferenceStructure(doc.content)
    const links = new Map<number,string>()
    for(const {node,at} of atoms) {
      const kind = node.type==='crmMention' ? 'person' : node.type==='crmCompanyMention' ? 'company' : node.type==='writingTopicLink' ? 'topic' : ''
      const id = node.attrs?.[kind+'Id']
      if (typeof id!=='string' || !isTarget(kind,id)) continue
      const params = new URLSearchParams({atom:String(at),[kind]:id})
      if (node.attrs?.mentionId) params.set('mention',String(node.attrs.mentionId))
      links.set(at,source+'&'+params)
    }
    const lines = new Map(connected.filter(({line})=>isTarget(line.kind,line.target)).map(({from,line})=>[from,source+'&connected='+encodeURIComponent(line.id)]))
    if (!links.size && !lines.size) continue
    for(const block of blocks) {
      let pos=block.start, text=''
      const parts:Excerpt['parts']=[]
      let href=lines.get(block.start)
      for(const node of block.children) {
        const prefix = node.type==='crmMention'||node.type==='crmCompanyMention' ? '@' : ''
        const display = node.text ?? (node.attrs?.label ? prefix+String(node.attrs.label) : ' ')
        const exact = links.get(pos)
        if (exact) {
          href ??= exact
          if (text.length>160) text=(parts.length?text.slice(0,70):'')+'…'+text.slice(-90)
          parts.push(text,{href:exact,name:display})
          text=''
        } else text+=display
        pos+=node.text?.length ?? 1
      }
      if (!href) continue
      const length = parts.length ? 130 : 220
      parts.push(text.length>length ? text.slice(0,length)+'…' : text)
      result.push({title,parts,href})
    }
  }
  return result
}
