import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openWorldDb, type WorldDb } from '../../server/worldDb.ts'
import { findCompanyMatches, selectedCompanyMatch } from '../../server/crmCompanyMatches.ts'
import { companyNameSimilarity } from '../../server/crmCompanyNames.ts'
const network = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('../../server/crmProfileMedia.ts', async original => ({ ...await original<object>(), fetchProfileResource: network.fetch }))
let db: WorldDb
const request = vi.fn<typeof fetch>()
beforeEach(() => {
  db = openWorldDb(':memory:'); db.putSettings({ T0:0,yPerYear:12,stepsPerYear:600,physicsSeed:42,qualityTier:'auto',firstRunComplete:true,lastBackupAt:null,autoBackupEnabled:false,createdAt:1,schemaVersion:1 })
  request.mockReset().mockImplementation(async url => Response.json(String(url).includes('clearbit') ? [] : { search: [] }))
  network.fetch.mockReset().mockImplementation(async (url: string) => {
    const site = new URL(url).hostname.replace(/^www\./, '')
    if (!['colossuscompute.com', 'colossus.com'].includes(site)) throw Error('No site')
    const text = site === 'colossuscompute.com' ? 'Space computing systems' : 'Business media and podcasts'
    const html = `<html><head><title>Colossus — ${text}</title><meta property="og:site_name" content="Colossus"><meta name="description" content="${text}"></head><body><p>Colossus</p><a href="https://www.linkedin.com/company/${site === 'colossuscompute.com' ? 'colossuscompute' : 'colossusmedia'}/">LinkedIn</a></body></html>`
    return { url:'https://' + site + '/', contentType:'text/html', bytes:new TextEncoder().encode(html) }
  })
})
afterEach(() => db.close())
const create = (id: string) => db.crm.command({ requestId:randomUUID(),operation:'create',collection:'companies',record:{id,name:'Colossus',urls:['linkedin.com/company/colossuscompute','linkedin.com/company/74352235']} })
it('proposes distinguishable same-name businesses using the saved profile slug without writing a guessed match', async () => {
  create('colossus')
  const before = db.crm.get('companies','colossus')!
  const result = await findCompanyMatches(db,before,()=>{},request)
  expect(result.matches.map(match => match.domain).sort()).toEqual(['colossus.com','colossuscompute.com'])
  expect(result.matches.find(match => match.domain === 'colossuscompute.com')).toMatchObject({ name:'Colossus', description:'Space computing systems', source:'Company website', reason:'Website links to a saved LinkedIn profile' })
  expect(db.crm.get('companies','colossus')).toEqual(before)
  const token = result.matches[0].token
  expect(selectedCompanyMatch(db,before,token).name).toBe('Colossus')
  create('another')
  expect(() => selectedCompanyMatch(db,db.crm.get('companies','another')!,token)).toThrow('out of date')
  db.crm.command({requestId:randomUUID(),operation:'update',collection:'companies',id:'colossus',expectedRecordRevision:before.revision,patch:{description:'My note'}})
  expect(() => selectedCompanyMatch(db,db.crm.get('companies','colossus')!,token)).toThrow('out of date')
})
it('accepts legal suffixes and small typos only as review candidates', () => {
  expect(companyNameSimilarity('Berkshire Hathaway', 'Berkshire Hathaway Inc.')).toBe(1)
  expect(companyNameSimilarity('Berkshire Hathway', 'Berkshire Hathaway')).toBeGreaterThan(.9)
  expect(companyNameSimilarity('Colossus', 'Colossus Computing')).toBeGreaterThan(.6)
  expect(companyNameSimilarity('Berkshire Hathaway', 'Northwood')).toBeLessThan(.6)
})
it('reports provider failure instead of claiming there are no company matches', async () => {
  create('colossus'); request.mockRejectedValue(Error('Offline')); network.fetch.mockRejectedValue(Error('Offline'))
  const result = await findCompanyMatches(db,db.crm.get('companies','colossus')!,()=>{},request)
  expect(result.matches).toEqual([]); expect(result.message).toContain('unavailable')
})
