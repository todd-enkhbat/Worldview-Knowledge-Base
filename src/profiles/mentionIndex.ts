import { thinkerAliases, thinkerNameKey } from '../reading/thinkerIdentity.ts'
import { epicNames } from '../reading/thinkerPortraits.ts'
import type { ReadingTopic } from '../reading/types.ts'
import type { ShelfBook } from '../bookshelf/types.ts'
import { buildMentionIndex, mentionName, searchMentionIndex, type MentionPerson } from '../writing/crmMentionSearch.ts'
import { peopleIndex, type Identity } from './identity.ts'

export type Choice = MentionPerson & { file?: Identity; aliases?: string[]; create?: boolean }
const bare = (name: string): Choice => ({ id: 'suggestion:' + name, fullName: name, firstName: '', lastName: '', emails: [], jobTitle: 'Profile' })

export function buildNameIndex(topics: ReadingTopic[], books: ShelfBook[], roster: MentionPerson[]) {
  const { people } = peopleIndex(topics, books, roster)
  const saved = new Set<string>()
  const contacts: Choice[] = roster.filter(p => p.company)
  const profiles: Choice[] = [], personal: Choice[] = []
  for (const file of people) {
    const p = file.contact
    const aliases = [file.name, ...file.aliases, ...(p ? [mentionName(p)] : [])]
    aliases.forEach(name => saved.add(thinkerNameKey(name)))
    const label = p && (p.jobTitle || p.companyNames?.[0] || p.emails[0])
    const profile = file.topic || file.books.length
    const person: Choice = { ...(p ?? bare(file.name)), file, aliases,
      jobTitle: [...new Set([p ? 'CRM' : '', profile ? file.books.length ? 'Author' : 'Profile' : '', label].filter(Boolean))].join(' · ') }
    if (p) contacts.push(person)
    if (profile) profiles.push({ ...person, id: file.key, fullName: file.name })
    else personal.push(person)
  }
  for (const name of ['Adam Smith', 'Hannah Arendt', 'Karl Marx', ...epicNames]) {
    if (!saved.has(thinkerNameKey(name))) profiles.push({ ...bare(name), jobTitle: epicNames.includes(name) ? 'Epic of Gilgamesh' : 'Profile' })
  }
  return {
    single: buildMentionIndex([...contacts, ...profiles.filter(p => p.file && !p.file.contact)]),
    double: buildMentionIndex([...profiles, ...personal]),
    profiles: buildMentionIndex(profiles),
  }
}

export function nameChoices(index: ReturnType<typeof buildNameIndex>, query: string, double: boolean): Choice[] {
  const term = query.trim()
  if (!double) return searchMentionIndex(index.single, term)
  const hits = searchMentionIndex(term ? index.double : index.profiles, term)
  if (!term) return hits
  const name = thinkerAliases(term)[0] || term
  const key = thinkerNameKey(name)
  if (!key || hits.some(hit => [mentionName(hit), ...hit.aliases ?? []].some(alias => thinkerNameKey(alias) === key))) return hits
  // Keep the best suggestion on Enter, with creation always visible one arrow away.
  const create = { ...bare(name), create: true, jobTitle: 'Create profile' }
  return [...hits.slice(0, 1), create, ...hits.slice(1)]
}
