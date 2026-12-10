import { randomUUID } from 'node:crypto'
import { companySuggestions, companyDomain, savedCompanyDomain } from './crmCompanySuggestions.ts'
import { companyNameKey, companyNameSimilarity } from './crmCompanyNames.ts'
import { companyPageNames, profileFromHtml } from './crmProfileExtract.ts'
import { fetchProfileResource, publicProfileUrl } from './crmProfileMedia.ts'
import { CrmError } from './crmStore.ts'
import { discoverProfileWebsite } from './crmProfileDiscovery.ts'
import type { WorldDb } from './worldDb.ts'
import type { CrmCompany } from '../src/crm/types.ts'
import type { CompanyEnrichmentMatch } from '../src/crm/companyMatchTypes.ts'

type Candidate = Omit<CompanyEnrichmentMatch, 'token'>
interface Issued { companyId: string; revision: number; generation: number; expires: number; match: Candidate }
const issued = new WeakMap<WorldDb, Map<string, Issued>>()
export function selectedCompanyMatch(db: WorldDb, company: CrmCompany, token: unknown) {
  const choice = typeof token === 'string' && issued.get(db)?.get(token)
  if (!choice || choice.companyId !== company.id || choice.revision !== company.revision || choice.generation !== db.getReplacementGeneration() || choice.expires < Date.now()) throw new CrmError('These matches are out of date. Search again before choosing a company.', 409)
  return choice.match
}

/** Proposals only: no data is written until the user chooses a match bound to this record revision. */
export async function findCompanyMatches(db: WorldDb, company: CrmCompany, current: () => void, request: typeof fetch = fetch, query = company.name) {
  if (!query.trim() || query.length > 160) throw new CrmError('Enter a company name up to 160 characters.')
  const linkedSlugs = company.urls.flatMap(raw => {
    const url = publicProfileUrl(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw)
    if (!url || !/^(?:www\.)?linkedin\.com$/i.test(new URL(url).hostname)) return []
    const slug = new URL(url).pathname.match(/^\/company\/([a-z][a-z0-9-]{2,60})\/?$/i)?.[1]
    return slug ? [slug.toLowerCase()] : []
  })
  const domains = new Set<string>()
  const saved = savedCompanyDomain(company)
  if (saved) domains.add(saved)
  for (const slug of [...new Set(linkedSlugs)].slice(0, 2)) domains.add(slug + '.com')
  const brand = companyNameKey(query).replace(/[^a-z0-9]/g, '')
  if (brand.length >= 3 && brand.length < 55) domains.add(brand + '.com')
  const candidates: Candidate[] = []
  let providerUnavailable = false
  const directory = companySuggestions(db.crm, query, true, request).then(async result => {
    current(); providerUnavailable = !!result.message
    for (const row of result.suggestions) {
      if (!row.website || row.id === company.id || companyNameSimilarity(row.name, query) < .6) continue
      candidates.push({ name: row.name, website: row.website, domain: row.domain, description: row.description || '', logoUrl: row.logoUrl, source: row.source === 'CRM' ? 'Saved CRM website' : row.source, sourceUrl: row.sourceUrl || row.website, reason: companyNameSimilarity(row.name, query) === 1 ? 'Matching company name' : 'Similar company name · please check' })
    }
    // A directory homepage alone has no sourced company facts. Include the
    // catalog even when autocomplete succeeds, and preserve its identity receipt.
    if (!result.suggestions.some(row => row.source === 'Wikidata')) {
      try {
        const catalog = await discoverProfileWebsite({ entityType: 'company', name: query }, request, { prefix: true, fuzzy: true, timeoutMs: 3500 })
        current()
        for (const row of catalog.suggestions) {
          const domain = companyDomain(row.url)
          if (domain && companyNameSimilarity(row.name, query) >= .6) candidates.push({ name: row.name, website: row.url, domain, description: row.description, logoUrl: 'https://' + domain + '/favicon.ico', source: row.source, sourceUrl: row.sourceUrl, reason: companyNameSimilarity(row.name, query) === 1 ? 'Matching company name' : 'Similar company name · please check' })
        }
      } catch { current(); providerUnavailable = true }
    }
  }).catch(() => { current(); providerUnavailable = true })
  await Promise.all([directory, ...[...domains].slice(0, 4).map(async domain => {
    let page
    for (const hostname of [domain, 'www.' + domain]) {
      try { page = await fetchProfileResource('https://' + hostname + '/', { current, ...(request !== fetch ? { fetch: request } : {}) }); break } catch { current() }
    }
    if (!page || !/html/i.test(page.contentType) || companyDomain(page.url) !== domain) return
    const html = new TextDecoder().decode(page.bytes)
    const names = companyPageNames(html).filter(name => companyNameSimilarity(name, query) >= .6)
    for (const name of names.slice(0, 2)) {
      try {
        const profile = profileFromHtml(html, page.url, name, { url: page.url, labels: { en: name } }).profile
        if (profile.entityType !== 'company' || companyNameSimilarity(profile.name, query) < .6) continue
        const savedProfile = linkedSlugs.some(slug => new RegExp('linkedin\\.com/company/' + slug + '(?:[/?#"\\s]|$)', 'i').test(html))
        candidates.push({ name: profile.name, website: page.url, domain, description: profile.description || '', logoUrl: profile.images?.find(image => image.isProfile)?.url || 'https://' + domain + '/favicon.ico', source: 'Company website', sourceUrl: page.url, reason: savedProfile ? 'Website links to a saved LinkedIn profile' : companyNameSimilarity(profile.name, query) === 1 ? 'Website uses this company name' : 'Website uses a similar company name · please check' })
        break
      } catch { /* A page without a named organization is not a company candidate. */ }
    }
  })])
  current()
  const latest = db.crm.get('companies', company.id)
  if (!latest || latest.revision !== company.revision || latest.archivedAt !== null || latest.mergedIntoId) throw new CrmError('This company changed during lookup. Search again from the latest details.', 409)
  const byDomain = new Map<string, Candidate>()
  // Keep catalog source receipts when the same website is also independently readable.
  for (const candidate of candidates.sort((a, b) => (a.source === 'Wikidata' ? 0 : a.source === 'Company website' ? 1 : 2) - (b.source === 'Wikidata' ? 0 : b.source === 'Company website' ? 1 : 2))) {
    if (!byDomain.has(candidate.domain)) byDomain.set(candidate.domain, candidate)
  }
  const choices = issued.get(db) || new Map<string, Issued>(); issued.set(db, choices)
  for (const [key, value] of choices) if (value.expires < Date.now()) choices.delete(key)
  if (choices.size > 300) choices.clear()
  const matches = [...byDomain.values()].sort((a, b) => Number(b.reason.includes('saved LinkedIn')) - Number(a.reason.includes('saved LinkedIn')) || companyNameSimilarity(b.name, query) - companyNameSimilarity(a.name, query)).slice(0, 6).map(match => {
    const token = randomUUID(); choices.set(token, { companyId: company.id, revision: company.revision, generation: db.getReplacementGeneration(), expires: Date.now() + 10 * 60_000, match }); return { ...match, token }
  })
  return { matches, message: matches.length ? 'Which company did you mean?' : providerUnavailable ? 'Company search is unavailable right now. Try again or enter the official website in Sources.' : 'No company match found. Try a fuller name or enter the official website in Sources.' }
}
