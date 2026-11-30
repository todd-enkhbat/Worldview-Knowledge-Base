export interface MentionPerson { company?: boolean; id: string; fullName: string; firstName: string; lastName: string; emails: string[]; jobTitle: string; companyNames?: string[]; avatarAssetId?: string | null }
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
export function searchMentionPeople(people: MentionPerson[], query: string, limit = 8): MentionPerson[] {
  const q = fold(query), tokens = q.split(/\s+/).filter(Boolean)
  return people.map(person => {
    const name = fold(mentionName(person)), words = name.split(/\s+/), detail = fold([person.jobTitle, ...person.emails, ...(person.companyNames ?? [])].join(' ')), all = name + ' ' + detail
    const score = !q ? 10 : name === q ? 0 : name.startsWith(q) ? 1 : tokens.every(token => words.some(word => word.startsWith(token))) ? 2 : name.includes(q) ? 3 : tokens.every(token => all.includes(token)) ? 4 : tokens.every(token => words.some(word => word.startsWith(token) || nearby(token, word))) ? 8 : Infinity
    return { person, score, name }
  }).filter(result => Number.isFinite(result.score)).sort((a,b) => a.score - b.score || a.name.localeCompare(b.name) || a.person.id.localeCompare(b.person.id)).slice(0, limit).map(result => result.person)
}
