export interface MentionPerson { tags?: string[]; revision?: number; aliases?: string[]; company?: boolean; id: string; fullName: string; firstName: string; lastName: string; emails: string[]; jobTitle: string; companyNames?: string[]; avatarAssetId?: string | null }
export const mentionName = (person: MentionPerson) => person.fullName.trim() || [person.firstName, person.lastName].filter(Boolean).join(' ') || person.emails[0] || 'Unnamed contact'
const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}@.]+/gu, ' ').trim()
function nearby(a: string, b: string) {
  if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false
  if (a === b) return true
  let i = 0, j = 0, edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue }
    if (++edits > 1) return false
    if (a.length === b.length) {
      if (a[i] === b[j + 1] && a[i + 1] === b[j]) { i += 2; j += 2 } else { i++; j++ }
    } else if (a.length > b.length) i++
    else j++
  }
  return edits + Number(i < a.length || j < b.length) <= 1
}
// The roster is replaced on a CRM revision. Normalize and alphabetize just once per revision.
export function buildMentionIndex(people: MentionPerson[]) {
  return people.map(person => {
    const name = fold(mentionName(person))
    const details = fold([...(person.aliases ?? []), person.jobTitle, ...person.emails, ...(person.companyNames ?? [])].join(' '))
    const aliases = (person.aliases ?? []).map(fold)
    return { person, name, aliases, words: name.split(/\s+/), all: name + ' ' + details }
  }).sort((a,b) => a.name.localeCompare(b.name) || a.person.id.localeCompare(b.person.id))
}

export function searchMentionIndex(rows: ReturnType<typeof buildMentionIndex>, query: string, limit = 8): MentionPerson[] {
  const q = fold(query)
  if (!q) return rows.slice(0, limit).map(row => row.person)
  const tokens = q.split(/\s+/)
  const buckets: MentionPerson[][] = [[], [], [], [], [], []]
  for (const row of rows) {
    const { name, words, all } = row
    const rank = name === q || row.aliases.includes(q) ? 0 : name.startsWith(q) || row.aliases.some(alias => alias.startsWith(q)) ? 1 :
      tokens.every(token => words.some(word => word.startsWith(token))) ? 2 : name.includes(q) ? 3 :
      tokens.every(token => all.includes(token)) ? 4 :
      tokens.every(token => words.some(word => word.startsWith(token) || nearby(token, word))) ? 5 : -1
    if (rank >= 0 && buckets[rank].length < limit) buckets[rank].push(row.person)
    if (buckets[0].length === limit) break
  }
  return buckets.flat().slice(0, limit)
}

export function searchMentionPeople(people: MentionPerson[], query: string, limit = 8) {
  return searchMentionIndex(buildMentionIndex(people), query, limit)
}
