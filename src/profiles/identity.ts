import type { ShelfBook } from '../bookshelf/types.ts'
import { thinkerAliases, thinkerNameKey } from '../reading/thinkerIdentity.ts'
import type { ReadingTopic } from '../reading/types.ts'
import { mentionName, type MentionPerson } from '../writing/crmMentionSearch.ts'

export const profileHref = (key: string) => '#/profiles?file=' + encodeURIComponent(key)
export const authorKey = (name: string) => 'author:' + thinkerNameKey(name)

export type Identity = {
  key: string
  name: string
  aliases: string[]
  topic?: ReadingTopic
  contact?: MentionPerson
  books: ShelfBook[]
  candidates: MentionPerson[]
}

function add<T>(map: Map<string, Set<T>>, key: string, value: T) {
  if (!key) return
  if (!map.has(key)) map.set(key, new Set())
  map.get(key)!.add(value)
}

function fullNameKey(value: string) {
  const key = thinkerNameKey(value)
  return key.includes(' ') && !value.includes('@') && !key.split(' ').some(part => part.length === 1) ? key : ''
}

/** A read-only projection. Only confirmed pairs are persisted. Never resolve a collision by list order. */
export function peopleIndex(topics: ReadingTopic[], books: ShelfBook[], contacts: MentionPerson[] = []) {
  const people: Identity[] = [], byKey = new Map<string, Identity>()
  const names = new Map<string, Set<Identity>>()
  function create(key: string, name: string, topic?: ReadingTopic) {
    const aliases = Array.from(new Set([...(topic?.aliases ?? []), ...thinkerAliases(name)])).filter(n => n !== name)
    const person: Identity = { key, name, aliases, topic, books: [], candidates: [] }
    people.push(person)
    byKey.set(key, person)
    return person
  }
  for (const topic of topics) {
    if (!topic.thinker) continue
    const file = create('topic:' + topic.id, topic.name, topic)
    for (const old of topic.previousIds ?? []) byKey.set('topic:' + old, file)
    for (const term of [file.name, ...file.aliases]) add(names, thinkerNameKey(term), file)
  }
  for (const book of books) {
    if (book.archivedAt) continue
    for (const raw of book.authors) {
      const name = raw.trim(), key = authorKey(name)
      if (!name || key === 'author:') continue
      const matches = names.get(thinkerNameKey(name))
      const file = byKey.get(key) ?? (matches?.size === 1 ? [...matches][0] : create(key, name))
      if (!file.books.includes(book)) file.books.push(book)
      byKey.set(key, file)
    }
  }
  const active = contacts.filter(p => !p.company)
  const byId = new Map(active.map(p => [p.id, p]))
  const pending = new Map<string, Set<Identity>>(), roster = new Map<string, Set<MentionPerson>>()
  function pair(file: Identity, p: MentionPerson) {
    file.contact = p
    byKey.set('crm:' + p.id, file)
  }
  for (const contact of active) add(roster, fullNameKey(mentionName(contact)), contact)
  for (const file of people) {
    const saved = file.topic?.profile?.crmId
    if (saved !== undefined) {
      const linked = saved && byId.get(saved)
      if (linked) pair(file, linked)
      continue
    }
    const candidates = new Set<MentionPerson>()
    for (const term of [file.name, ...file.aliases]) {
      for (const p of roster.get(fullNameKey(term)) ?? []) {
        candidates.add(p)
        add(pending, p.id, file)
      }
    }
    file.candidates = [...candidates]
  }
  for (const contact of active) {
    const key = 'crm:' + contact.id
    if (byKey.has(key)) continue
    const files = pending.get(contact.id)
    const candidate = files?.size === 1 ? [...files][0] : undefined
    if (candidate?.candidates.length === 1) pair(candidate, contact)
    else pair(create(key, mentionName(contact)), contact)
  }
  return { people, byKey }
}
