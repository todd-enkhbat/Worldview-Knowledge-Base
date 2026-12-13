import { thinkerNameKey } from '../reading/thinkerIdentity.ts'
import { epicFigure, philosophyEntries, portraitInfo, thinkerPortrait } from '../reading/thinkerPortraits.ts'
import { eras, type ProfileFacts, type ReadingSnapshot } from '../reading/types.ts'
import type { GraphModel } from '../reading/graphModel.ts'
import type { CanonicalTopic } from '../reading/topics.ts'
import type { Identity, peopleIndex } from './identity.ts'

import { tagKey, uniqueTags } from './tags.ts'

export const scopes = {
  authors: 'Authors & thinkers', people: 'People', linked: 'Both', concepts: 'Concepts',
}
export type Scope = keyof typeof scopes
type Category = Scope | 'all' | 'philosophers' | 'published'
export const sorts = { featured: 'Highlights', name: 'Name A–Z', era: 'Era', links: 'Most connected', recent: 'Recently updated' }

function period(year: number) {
  return year < 500 ? 'Ancient' : year < 1500 ? 'Medieval' : year < 1800 ? 'Early modern' : year < 1945 ? 'Modern' : 'Contemporary'
}

/** Only use biographical evidence. A CRM entry or an open-ended birth date is not evidence of life. */
export function biography(text: string, facts?: ProfileFacts) {
  const dates = /\((?:c\.\s*)?(\d{1,4})\s*(BC[E]?)?\s*[–—-]\s*(?:c\.\s*)?(\d{1,4})\s*(BC[E]?|AD|CE)?\)/i.exec(text)
  const born = /\(born\s+(\d{3,4})\)/i.exec(text)
  const century = /(\d{1,2})(?:st|nd|rd|th)[ -]century(?:\s+(BCE?|AD|CE))?/i.exec(text)
  const year = dates ? (dates[2] || /^BC/i.test(dates[4]) ? -1 : 1) * Number(dates[1])
    : born ? Number(born[1]) : century ? (/^BC/i.test(century[2]) ? -1 : 1) * (Number(century[1]) * 100 - 50) : undefined
  const era = facts?.era ?? (year !== undefined ? period(year) : /\b(ancient|classical greek)\b/i.test(text) ? 'Ancient' : /\bmedieval\b/i.test(text) ? 'Medieval' : 'Unknown')
  const life = facts?.life ?? (dates || /\(died \d/i.test(text) ? 'Deceased' : 'Unknown')
  return { era, life, year, dates: dates?.[0].slice(1, -1) ?? born?.[0].slice(1,-1) }
}

function describe(person: Identity, graph: GraphModel, concept?: CanonicalTopic) {
  const { topic, contact, name, books } = person
  const graphKey = person.key.startsWith('author:') ? 'topic:' + person.key : person.key
  const portrait = (topic || books.length) && !topic?.skipPortraitLookup ? thinkerPortrait(name,topic?.wikidataId) : undefined
  const image = topic?.portrait || portrait?.image
  const description = topic?.publicDescription || ((topic || books.length) && (portraitInfo(name,topic?.wikidataId)?.description ?? epicFigure(name)?.description ?? philosophyEntries.get(name.toLowerCase())?.summary)) || ''
  const role = topic?.profile?.role || (concept ? 'Concept' : /\bphilosophers?\b/i.test(description + ' ' + contact?.jobTitle) ? 'Philosopher'
    : contact?.jobTitle || (books.length ? 'Author' : epicFigure(name) ? 'Character' : topic ? 'Thinker' : 'Contact'))
  const count = graph.adjacent.get(graphKey)?.size ?? 0
  const updated = Math.max(topic?.updatedAt || topic?.createdAt || 0, ...books.map(b => b.updatedAt))
  const fields = [name, ...person.aliases, contact?.fullName, contact?.jobTitle, ...contact?.companyNames ?? [], ...contact?.emails ?? [],
    ...books.map(b => b.title), description, role, ...contact?.tags ?? []]
  const category: Category[] = concept ? ['all','concepts'] : ['all']
  if (contact) category.push('people')
  if (topic || books.length) category.push('authors')
  if (books.length) category.push('published')
  if (category.includes('authors') && /\bphilosophers?\b/i.test(role)) category.push('philosophers')
  if (contact && (topic || books.length)) category.push('linked')
  return { ...person, graphKey, concept, role, image, tags:uniqueTags(contact?.tags ?? []), localTags:[] as string[], tagKeys:[] as string[], description, count, updated, references:0, category,
    search: thinkerNameKey(fields.filter(Boolean).join(' ')), ...biography(description, topic?.profile) }
}

export type FileRecord = ReturnType<typeof describe>
export function directory(index: ReturnType<typeof peopleIndex>, canonical: CanonicalTopic[], graph: GraphModel, tags:ReadingSnapshot['profileTags'] = []) {
  const files = index.people.map(person => describe(person, graph))
  const direct = new Map(files.map(f => [f.key, f]))
  const lookup = new Map(direct)
  for (const [key, person] of index.byKey) lookup.set(key, direct.get(person.key)!)
  for (const concept of canonical) {
    const key = concept.readingTopicIds.length ? 'topic:' + concept.id : concept.id
    const existing = lookup.get(key)
    if (existing) continue
    const file = describe({ name:concept.name, aliases:concept.terms ?? [], key, books:[], candidates:[] }, graph, concept)
    files.push(file)
    for (const id of concept.readingTopicIds) lookup.set('topic:' + id, file)
    lookup.set(key, file)
  }
  for (const file of files) lookup.set(file.graphKey, file)
  // Separate mentions in one document share a graph neighbor but each is a reference.
  for (const edge of graph.edges) {
    if (edge.origin !== 'writing' && !edge.profileNote) continue
    const file = lookup.get(edge.to)
    if (file) file.references++
  }
  for (const {key,tags:labels} of tags) {
    const file = lookup.get(key)
    if (!file) continue
    file.tagKeys.push(key)
    file.localTags = uniqueTags([...file.localTags,...labels])
    file.tags = uniqueTags([...file.tags,...labels])
    file.search += ' ' + thinkerNameKey(labels.join(' '))
  }
  return { files, lookup }
}
const collator = new Intl.Collator(undefined, { numeric:true, sensitivity:'base' })
const byName = (a:FileRecord,b:FileRecord) => collator.compare(a.name,b.name) || a.key.localeCompare(b.key)
const eraRank = (file:FileRecord) => file.era === 'Unknown' ? eras.length : eras.indexOf(file.era)
// Reward repeated references and the breadth of connected work equally.
const highlights = (file:FileRecord) => file.references + file.count
export function filterFiles(files:FileRecord[], scope:Category, query:string, era:string, life:string, sort:keyof typeof sorts, tag='', kind='') {
  const tokens = thinkerNameKey(query).split(' ').filter(Boolean)
  const rows = files.filter(file => file.category.includes(scope)
    && (!tag || file.tags.some(label=>tagKey(label)===tagKey(tag)))
    && (!kind || file.category.includes(kind as Category))
    && (!era || (!file.concept && file.era === era)) && (!life || (!file.concept && file.life === life))
    && tokens.every(term => file.search.includes(term)))
  return rows.sort((a,b) => (sort === 'links' ? b.count-a.count
    : sort === 'era' ? eraRank(a)-eraRank(b) || (a.year ?? Infinity)-(b.year ?? Infinity)
    : sort === 'recent' ? b.updated-a.updated : sort === 'name' ? 0
    : highlights(b)-highlights(a) || b.references-a.references || b.books.length-a.books.length) || byName(a,b))
}
