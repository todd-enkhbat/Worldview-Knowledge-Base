import type { ReadingTopic } from './types.ts'

/** Identity aliases are explicit; spelling similarity alone must never merge people. */
export const thinkerNameKey = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[’'ʿʻ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
// https://plato.stanford.edu/entries/ibn-sina/
const identities = [
  ['Avicenna', 'Ibn Sina', 'Ibn Sinna', 'Ibn-Sīnā', 'Abū-ʿAlī al-Ḥusayn ibn-ʿAbdallāh Ibn-Sīnā'],
]
export function thinkerAliases(name: string): string[] {
  return identities.find(names => names.some(alias => thinkerNameKey(alias) === thinkerNameKey(name))) ?? []
}
const keys = (name: string) => [name, ...thinkerAliases(name)].map(thinkerNameKey)
export function thinkerNamesMatch(left: string, right: string): boolean {
  const a = keys(left), b = keys(right)
  if (a.some(key => b.includes(key))) return true
  const first = thinkerNameKey(left).split(' '), second = thinkerNameKey(right).split(' ')
  // Require both given name and surname, allowing initials and omitted middle names.
  if (first.length < 2 || second.length < 2 || first.at(-1) !== second.at(-1)) return false
  const short = first.length <= second.length ? first : second, long = first.length <= second.length ? second : first
  const same = (a: string, b: string) => a === b || (a.length === 1 || b.length === 1) && a[0] === b[0]
  if (!same(short[0],long[0])) return false
  let at = 1
  return short.slice(1,-1).every(part => {
    while (at < long.length-1 && !same(part,long[at])) at++
    return at++ < long.length-1
  })
}
export function resolveThinker(name: string, topics: readonly ReadingTopic[]): ReadingTopic | undefined {
  const candidates = topics.filter(topic => topic.thinker)
  const exact = candidates.filter(topic => [topic.name, ...topic.aliases ?? []].some(alias => keys(alias).some(key => keys(name).includes(key))))
  if (exact.length) return canonicalThinker(exact)
  const matches = candidates.filter(topic => [topic.name, ...topic.aliases ?? []].some(alias => thinkerNamesMatch(name,alias)))
  return matches.length === 1 ? matches[0] : undefined
}

/** Exact normalized aliases and public entity IDs are safe to consolidate automatically. */
export function sameThinkerIdentity(a: ReadingTopic, b: ReadingTopic): boolean {
  if (!a.thinker || !b.thinker) return false
  if (a.profile?.crmId !== undefined && b.profile?.crmId !== undefined && a.profile.crmId !== b.profile.crmId) return false
  if (a.wikidataId && b.wikidataId) return a.wikidataId === b.wikidataId
  return [a.name,...a.aliases ?? []].some(left => [b.name,...b.aliases ?? []].some(right => keys(left).some(key => keys(right).includes(key))))
}
export function canonicalThinker(topics: readonly ReadingTopic[]): ReadingTopic | undefined {
  if (!topics.length) return undefined
  if (new Set(topics.flatMap(topic => topic.wikidataId ? [topic.wikidataId] : [])).size > 1) return undefined
  return [...topics].sort((a,b) => a.createdAt-b.createdAt || a.id.localeCompare(b.id))[0]
}

export function thinkerSuggestions(names: Iterable<string>, topics: readonly ReadingTopic[], term: string): string[] {
  const canonical = new Map<string,string>()
  for (const name of names) {
    const saved = resolveThinker(name,topics)
    const label = saved?.name ?? name
    canonical.set(thinkerNameKey(label),label)
  }
  const matched = resolveThinker(term,topics)
  if (term && thinkerAliases(term).length && !matched) canonical.set(thinkerNameKey(thinkerAliases(term)[0]),thinkerAliases(term)[0])
  const hits = [...canonical.values()].filter(name => [name,...thinkerAliases(name),...(topics.find(t=>t.name===name)?.aliases ?? [])].some(alias => thinkerNameKey(alias).includes(thinkerNameKey(term)) || thinkerNamesMatch(alias,term))).slice(0,8)
  if (matched && !hits.includes(matched.name)) hits.unshift(matched.name)
  if (term && !hits.length) hits.push(term)
  return hits
}
