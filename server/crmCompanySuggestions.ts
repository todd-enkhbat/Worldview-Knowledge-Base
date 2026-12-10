import { isIP } from 'node:net'
import type { CrmCompany } from '../src/crm/types.ts'
import type { SqliteCrmStore } from './crmStore.ts'
import { CrmError } from './crmStore.ts'
import { discoverProfileWebsite } from './crmProfileDiscovery.ts'

export interface CompanySuggestion { id?: string; name: string; domain: string; website: string; logoUrl: string; logoAssetId?: string | null; source: 'CRM' | 'Clearbit' | 'Wikidata'; sourceUrl?: string; description?: string }
const key = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
export function companyDomain(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw)
    const host = url.hostname.replace(/^www\./, '')
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.port && !isIP(host) && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(host) && !/\.(local|localhost|internal|test|invalid)$/i.test(host) ? host : ''
  } catch { return '' }
}
const profileHosts = new Set(['linkedin.com', 'x.com', 'twitter.com', 'facebook.com', 'instagram.com', 'crunchbase.com', 'github.com', 'youtube.com', 'wikipedia.org', 'wikidata.org'])
export function savedCompanyDomain(company: Pick<CrmCompany, 'domain' | 'urls'>) {
  return companyDomain(company.domain) || company.urls.map(companyDomain).find(domain => domain && !profileHosts.has(domain) && ![...profileHosts].some(host => domain.endsWith('.' + host))) || ''
}
const icon = (domain: string) => domain ? 'https://' + domain + '/favicon.ico' : ''
export function savedCompanySuggestions(store: SqliteCrmStore, query: string): CompanySuggestion[] {
  const q = key(query)
  return store.rows('companies', false).filter(company => !company.mergedIntoId && (!q || key(company.name).includes(q) || key(company.domain).includes(q) || company.urls.some(url => key(url).includes(q))))
    .sort((a, b) => Number(key(b.name).startsWith(q)) - Number(key(a.name).startsWith(q)) || a.name.localeCompare(b.name)).slice(0, 8).map(company => {
      const domain = savedCompanyDomain(company)
      return { id: company.id, name: company.name, domain, website: domain ? 'https://' + domain : '', logoUrl: company.logoUrl || icon(domain), logoAssetId: company.logoAssetId, source: 'CRM' }
    })
}
const cache = new Map<string, { until: number; rows: CompanySuggestion[] }>()
/** Only the company search text leaves the workspace, never the contact being edited. */
export async function companySuggestions(store: SqliteCrmStore, raw: unknown, online = false, request: typeof fetch = fetch) {
  if (typeof raw !== 'string' || raw.length > 160) throw new CrmError('Enter a company name of up to 160 characters.')
  const query = raw.trim(), local = savedCompanySuggestions(store, query)
  if (!online || query.length < 2) return { suggestions: local }
  let rows: CompanySuggestion[] = [], message = ''
  const cached = request === fetch ? cache.get(query.toLowerCase()) : undefined
  if (cached && cached.until > Date.now()) rows = cached.rows
  else {
    try {
      const url = new URL('https://autocomplete.clearbit.com/v1/companies/suggest')
      url.searchParams.set('query', query)
      const response = await request(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(3500), headers: { accept: 'application/json' } })
      if (!response.ok) throw new Error()
      const body = await response.text()
      if (body.length > 256000) throw new Error()
      const data: unknown = JSON.parse(body)
      if (!Array.isArray(data)) throw new Error()
      rows = data.slice(0, 12).flatMap(item => {
        const domain = companyDomain(item?.domain)
        return domain && typeof item?.name === 'string' && item.name.trim() ? [{ name: item.name.slice(0, 300), domain, website: 'https://' + domain, logoUrl: icon(domain), source: 'Clearbit' as const }] : []
      })

    } catch { message = 'Online company search is unavailable. Saved companies still work; you can also enter a name or website.' }
    if (!rows.length) {
      try {
        const result = await discoverProfileWebsite({ entityType: 'company', name: query }, request, { prefix: true, fuzzy: true, timeoutMs: 3500 })
        rows = result.suggestions.map(item => { const domain = companyDomain(item.url); return { name: item.name, domain, website: item.url, logoUrl: icon(domain), source: 'Wikidata', sourceUrl: item.sourceUrl, description: item.description } })
        message = ''
      } catch { /* Keep saved suggestions and the provider failure visible. */ }
    }
  }
  if (request === fetch && !message) { if (cache.size > 100) cache.clear(); cache.set(query.toLowerCase(), { until: Date.now() + 300000, rows }) }
  const domains = new Set(local.map(row => row.domain).filter(Boolean)), names = new Set(local.filter(row => row.domain).map(row => key(row.name)))
  return { suggestions: [...local, ...rows.filter(row => !domains.has(row.domain) && !names.has(key(row.name)))].slice(0, 12), ...(message ? { message } : {}) }
}
