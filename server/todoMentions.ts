import type { StudyState } from '../src/study/model.ts'
import type { QuoteLibrary } from '../src/quotes/model.ts'
import type { WorldDb } from './worldDb.ts'
import type { BookshelfSnapshot } from '../src/bookshelf/types.ts'
import type { WritingSnapshot } from '../src/writing/types.ts'
import type { KnowledgeSnapshot } from '../src/knowledge/types.ts'
import type { ReadingSnapshot } from '../src/reading/types.ts'
import { resolveTopics, topicHref } from '../src/reading/topics.ts'
import { crmMentionHref } from '../src/writing/crmMentionModel.ts'

export function searchTodoMentions(db: WorldDb, input: Record<string, unknown>) {
  const query = typeof input.query === 'string' ? input.query.trim().slice(0,100).toLocaleLowerCase() : ''
  if (!query || input.workspaceToken !== db.crm.workspaceFingerprint() || db.getKv('importInProgress') !== undefined) return []
  const results: {label:string; kind:string; href:string}[] = []
  function add(label:string, kind:string, href:string) {
    if (label?.toLocaleLowerCase().includes(query)) results.push({label,kind,href})
  }
  const rank = (s:string) => s.toLowerCase() === query ? 0 : s.toLowerCase().startsWith(query) ? 1 : 2
  if (!input.topicsOnly || input.crmOnly === true) {
    for (const p of db.crm.list('people',{q:query,limit:100}).rows) add(p.fullName,'Person',crmMentionHref(p.id))
    for (const c of db.crm.list('companies',{q:query,limit:100}).rows) add(c.name,'Company',crmMentionHref(c.id,true))
  }
  if (input.crmOnly === true) return results.sort((a,b)=>rank(a.label)-rank(b.label)||a.label.localeCompare(b.label)).slice(0,12)
  const sources = db.getKv<KnowledgeSnapshot>('knowledge.v1')?.sources ?? []
  const reading = db.getKv<ReadingSnapshot>('reading.v1')
  for (const topic of resolveTopics(sources,reading?.topics ?? [],reading?.items ?? [])) add(topic.name,'Concept',topicHref(topic.id))
  if (!input.topicsOnly) {
    for (const b of db.getKv<BookshelfSnapshot>('bookshelves.v1')?.books ?? []) if (!b.archivedAt) add(b.title,b.kind,'#/bookshelf?book='+encodeURIComponent(b.id))
    for (const d of db.getKv<WritingSnapshot>('writing.v1')?.docs ?? []) if (!d.archivedAt) add(d.title,'Writing','#/write?doc='+encodeURIComponent(d.id))
    for (const f of reading?.folders ?? []) if (!f.deletedAt) add(f.name,'Folder','#/library?folder='+encodeURIComponent(f.id))
    for (const a of db.getKv<StudyState>('study.v1')?.applications ?? []) add([a.opportunity,a.organization].filter(Boolean).join(' · '),'Application','#/applications?application='+encodeURIComponent(a.id))
    for (const q of db.getKv<QuoteLibrary>('quotes.v1')?.quotes ?? []) add(q.text,'Quote','#/quotes?quote='+encodeURIComponent(q.id))
    for (const s of sources) if (!s.excluded && !s.deleted) add(s.title,'Library','#/library?source='+encodeURIComponent(s.id))
  }
  return results.sort((a,b)=>rank(a.label)-rank(b.label)||a.label.localeCompare(b.label)).slice(0,12)
}
