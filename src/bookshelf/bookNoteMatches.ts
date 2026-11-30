import { parseVaultMetadata } from '../knowledge/vault.ts'
import type { KnowledgeSource, SourceVersion } from '../knowledge/types.ts'
import type { ShelfBook } from './types.ts'

const fold = (s:string) => s.normalize('NFKC').toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim()
const words = (s:string) => new RegExp('(?<![\\p{L}\\p{N}])'+s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![\\p{L}\\p{N}])','iu')

export function bookNoteMatches(books:ShelfBook[], sources:KnowledgeSource[], versions:SourceVersion[]) {
  const active = books.filter(b=>!b.archivedAt && b.kind==='book')
  const current = new Map(versions.map(v=>[v.id,v]))
  const works = active.map(book=>({book,title:fold(book.title),pattern:words(fold(book.title)),authors:book.authors.map(fold).filter(Boolean).map(words)}))
  const byTitle = new Map<string,Set<string>>()
  for (const {book,title} of works) {
    const authors=byTitle.get(title) ?? new Set<string>()
    authors.add(book.authors.map(fold).sort().join('|'))
    byTitle.set(title,authors)
  }
  const matches = new Map<string,KnowledgeSource[]>()
  for (const source of sources) {
    if(source.deleted || source.excluded) continue
    const version=current.get(source.currentVersionId)
    const title=fold(source.title.replace(/\.(md|markdown)$/i,''))
    const body=fold(version?.text ?? '')
    const refs=new Set(parseVaultMetadata(version?.text ?? '').links.map(link=>fold(link.target.split('/').at(-1) ?? '')))
    const content=title+' '+body
    const candidates=works.filter(work=>work.title && (title===work.title || refs.has(work.title) || work.pattern.test(content) && (work.title.length>=4 || work.authors.some(author=>author.test(content)))))
    for(const work of candidates) {
      if(byTitle.get(work.title)!.size>1 && !work.authors.some(author=>author.test(content))) continue
      const list=matches.get(work.book.id) ?? []
      list.push(source);matches.set(work.book.id,list)
    }
  }
  return matches
}
