import { createHash } from 'node:crypto'
import type { CrmCandidate, CrmEducationSuggestion, CrmPerson } from '../src/crm/types.ts'

const key = (name: string) => name.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const aliases = new Map([['columbia seas', 'columbia university'], ['columbia engineering', 'columbia university'], ['uoft', 'university of toronto'], ['u of t', 'university of toronto']])
const schoolKey = (name: string) => aliases.get(key(name)) ?? key(name)
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export const schoolDismissalKey = (organization: string) => digest(schoolKey(organization))
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

function namedSchools(headline: string) {
  return headline.split(/[|·;\n]/u).map(segment => segment.trim()
    .replace(/^(?:(?:[\p{L} .-]{1,45} )?(?:student|candidate) (?:at|@)|studied at|graduated from|alum(?:nus|na)? (?:of|at))\s+/iu, '')
    .replace(/\s+['’]\d{2}$/u, '').trim())
    .filter(segment => segment.length >= 3 && segment.length <= 160 &&
      (aliases.has(key(segment)) || /^(?:University of [\p{Lu}][\p{L}.’'-]*(?: (?:of|at|and|the|[\p{Lu}][\p{L}.’'-]*)){0,7}|[\p{Lu}][\p{L}.’'-]*(?: (?:[\p{Lu}][\p{L}.’'-]*|of|and|the)){0,8} (?:University|College|School|Institute|Academy)(?: of [\p{Lu}][\p{L}.’'-]*(?: (?:and|[\p{Lu}][\p{L}.’'-]*)){0,5})?)$/u.test(segment)))
}

// Use the latest accepted headline for this contact. Unreviewed captures and body text
// can mention unrelated people, employers or schools.
export function educationSuggestions(person: CrmPerson, capture?: CrmCandidate): CrmEducationSuggestion[] {
  const retained = capture?.status === 'accepted' && capture.provider === 'profile-capture' && capture.targetId === person.id && object(capture.profileCapture) ? capture.profileCapture : undefined
  const profile = retained && object(retained.profile) && retained.profile.entityType === 'person' ? retained.profile : undefined
  const source = retained && object(retained.source) ? retained.source : undefined
  const headline = profile && typeof profile.headline === 'string' ? profile.headline.trim() : ''
  const excerpt = (headline || person.jobTitle).trim().slice(0, 2000)
  const address = headline && typeof source?.url === 'string' ? URL.parse(source.url) : null
  const url = address && ['https:', 'http:'].includes(address.protocol) && !address.username && !address.password ? address.href : ''
  const sourceRef = url ? capture?.sourceRefs.find(ref => ref.provider === 'profile-capture' && ref.url === url) : undefined
  const seen = new Set(person.affiliations?.filter(role => role.kind === 'education').map(role => schoolKey(role.organization)))
  return namedSchools(excerpt).flatMap(organization => {
    const name = schoolKey(organization)
    if (seen.has(name)) return []
    seen.add(name)
    if (person.dismissedEducationSuggestions?.includes(schoolDismissalKey(organization))) return []
    const id = digest(JSON.stringify([name, excerpt, url, sourceRef?.version]))
    return [{ id, organization, excerpt, sourceLabel: headline ? 'Captured profile headline' : 'Saved headline', ...(url ? { url } : {}), ...(sourceRef ? { sourceRef } : {}) }]
  })
}
