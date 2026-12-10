import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openWorldDb, type WorldDb } from '../../server/worldDb.ts'
import { SqliteCrmStore } from '../../server/crmStore.ts'
import { companyDomain, companySuggestions } from '../../server/crmCompanySuggestions.ts'
let db: WorldDb, store: SqliteCrmStore
beforeEach(() => { db = openWorldDb(':memory:'); db.putSettings({ T0: 0, yPerYear: 12, stepsPerYear: 600, physicsSeed: 42, qualityTier: 'auto', firstRunComplete: true, lastBackupAt: null, autoBackupEnabled: false, createdAt: 1, schemaVersion: 1 }); store = new SqliteCrmStore(db) })
afterEach(() => db.close())
const create = (record: Record<string, unknown>) => store.command({ requestId: randomUUID(), operation: 'create', collection: 'companies', record })
it('prioritizes saved companies by partial name and domain and omits archived and merged rows', async () => {
  create({ id: 'core', name: 'Core Automation', domain: 'coreauto.com', logoUrl: 'https://coreauto.com/icon.png' })
  create({ name: 'Core Old', archivedAt: 1 }); create({ name: 'Core Merged', mergedIntoId: 'core' })
  const request = vi.fn<typeof fetch>()
  expect((await companySuggestions(store, 'coreauto', false, request)).suggestions).toEqual([expect.objectContaining({ id: 'core', website: 'https://coreauto.com', logoUrl: 'https://coreauto.com/icon.png', source: 'CRM' })])
  expect(request).not.toHaveBeenCalled()
})
it('deduplicates online domains against saved companies and never sends personal details', async () => {
  create({ name: 'Core Automation', domain: 'coreauto.com' })
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify([{ name: 'Coreauto', domain: 'coreauto.com' }, { name: 'Core Labs', domain: 'corelabs.com', logo: null }, { name: 'Bad', domain: '127.0.0.1' }])))
  const result = await companySuggestions(store, 'Core', true, request)
  expect(result.suggestions).toHaveLength(2)
  expect(result.suggestions[0].source).toBe('CRM')
  expect(result.suggestions[1]).toMatchObject({ name: 'Core Labs', logoUrl: 'https://corelabs.com/favicon.ico', source: 'Clearbit' })
  expect(String(request.mock.calls[0][0])).toBe('https://autocomplete.clearbit.com/v1/companies/suggest?query=Core')
  expect(store.rows('companies')).toHaveLength(1)
})
it('retains local results with an actionable message when online providers fail', async () => {
  create({ name: 'Core Automation', domain: 'coreauto.com' })
  const request = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'))
  const result = await companySuggestions(store, 'Core', true, request)
  expect(result.suggestions).toHaveLength(1); expect(result.message).toContain('unavailable')
})
it('rejects credentials, private hosts and malformed domains', () => {
  for (const value of ['http://127.0.0.1', 'localhost', 'https://user:secret@example.com', 'company.local', 'javascript:alert(1)', 'http://10.0.0.1']) expect(companyDomain(value)).toBe('')
  expect(companyDomain('https://www.coreauto.com/about')).toBe('coreauto.com')
})
it('falls back to online Wikidata organizations when the first directory is unavailable', async () => {
  const claim = (value: unknown) => ({ mainsnak: { datavalue: { value } } })
  const request = vi.fn<typeof fetch>(async raw => {
    const url = new URL(String(raw))
    if (url.hostname === 'autocomplete.clearbit.com') throw Error('unavailable')
    return Response.json(url.searchParams.get('action') === 'wbsearchentities' ? { search: [{ id: 'Q1', label: 'Core Automation', description: 'Technology company' }] } : { entities: { Q1: { claims: { P31: [claim({ id: 'Q4830453' })], P856: [claim('https://coreauto.com')] } } } })
  })
  const result = await companySuggestions(store, 'Core', true, request)
  expect(result.suggestions).toEqual([expect.objectContaining({ name: 'Core Automation', domain: 'coreauto.com', source: 'Wikidata' })])
  expect(result.message).toBeUndefined()
})

it('does not mistake a LinkedIn company profile for the business website', async () => {
  create({ name: 'Core Automation', urls: ['https://www.linkedin.com/company/core-auto/'] })
  expect((await companySuggestions(store, 'coreauto')).suggestions[0]).toMatchObject({ domain: '', website: '' })
})
it('does not hide an online website behind an empty same-named CRM record', async () => {
  create({ id:'berkshire', name:'Berkshire Hathaway' })
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json([{ name:'Berkshire Hathaway', domain:'berkshirehathaway.com' }]))
  const result = await companySuggestions(store,'Berkshire Hathaway',true,request)
  expect(result.suggestions).toContainEqual(expect.objectContaining({ website:'https://berkshirehathaway.com', source:'Clearbit' }))
  expect(store.get('companies','berkshire')!.domain).toBe('')
})
