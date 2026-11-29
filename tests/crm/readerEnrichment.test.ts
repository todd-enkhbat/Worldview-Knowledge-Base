import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { openWorldDb } from '../../server/worldDb.ts'
import { enrichReaderRecord } from '../../server/readerEnrichment.ts'
const network = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('../../server/crmProfileMedia.ts', async original => ({ ...await original<object>(), fetchProfileResource: network.fetch }))
afterEach(() => vi.resetAllMocks())
it('enriches a saved bare domain with first-party metadata but refuses a different organization name', async () => {
  const db = openWorldDb(':memory:')
  db.putSettings({ T0:0,yPerYear:12,stepsPerYear:600,physicsSeed:42,qualityTier:'auto',firstRunComplete:true,lastBackupAt:null,autoBackupEnabled:false,createdAt:1,schemaVersion:1 })
  for (const [id,name] of [['northwood','Northwood'],['school','Northwood Elementary']]) db.crm.command({ requestId: randomUUID(), operation:'create', collection:'companies', record:{id,name,urls:['northwoodspace.io']} })
  const html = '<html><head><title>Northwood</title><meta property="og:site_name" content="Northwood"><meta name="description" content="A global ground network for space communications"></head><body>Northwood <a href="mailto:contact@northwoodspace.io">Contact</a></body></html>'
  network.fetch.mockResolvedValue({ url:'https://northwoodspace.io/', bytes:new TextEncoder().encode(html), contentType:'text/html' })
  try {
    const result = await enrichReaderRecord(db,'/tmp','company','northwood',randomUUID(),2000,()=>{},()=>{})
    expect(result.fields).toContain('description'); expect(db.crm.get('companies','northwood')!.domain).toBe('northwoodspace.io')
    const wrong = await enrichReaderRecord(db,'/tmp','company','school',randomUUID(),2000,()=>{},()=>{})
    expect(wrong.fields).not.toContain('description'); expect(db.crm.get('companies','school')!.description).toBe('')
  } finally { db.close() }
})
it('offers Berkshire matches without a website, then fills catalog facts after explicit confirmation', async () => {
  const db = openWorldDb(':memory:')
  db.putSettings({ T0:0,yPerYear:12,stepsPerYear:600,physicsSeed:42,qualityTier:'auto',firstRunComplete:true,lastBackupAt:null,autoBackupEnabled:false,createdAt:1,schemaVersion:1 })
  const logoAssetId = 'crm-avatar-' + 'a'.repeat(64)
  db.putAssetMeta({id:logoAssetId,kind:'image',mime:'image/png',bytes:1,createdAt:1,nodeId:null})
  db.crm.command({requestId:randomUUID(),operation:'create',collection:'companies',record:{id:'berkshire',name:'Berkshire Hathway',urls:['https://www.linkedin.com/company/berkshirehathaway/'],logoAssetId}})
  const claim = (value:unknown) => ({ mainsnak:{datavalue:{value}} })
  const company = { labels:{en:{value:'Berkshire Hathaway'}},descriptions:{en:{value:'American conglomerate holding company'}},claims:{ P31:[claim({id:'Q4830453'})],P856:[claim('https://www.berkshirehathaway.com/')],P159:[claim({id:'QOmaha'})],P452:[claim({id:'QIndustry'})] } }
  // Use numeric entity identifiers as required by the catalog protocol.
  company.claims.P159=[claim({id:'Q2'})]; company.claims.P452=[claim({id:'Q3'})]
  const request = vi.fn<typeof fetch>(async raw => {
    const url = new URL(String(raw))
    if (url.hostname.includes('clearbit')) return Response.json([])
    if (url.searchParams.get('action') === 'wbsearchentities') return Response.json({search:[{id:'Q1',label:'Berkshire Hathaway',description:'American conglomerate holding company'}]})
    return Response.json({entities:url.searchParams.get('ids') === 'Q1' ? {Q1:company} : {Q2:{labels:{en:{value:'Omaha'}}},Q3:{labels:{en:{value:'Conglomerate'}}}}})
  })
  network.fetch.mockImplementation(async (url:string) => {
    if (!new URL(url).hostname.includes('berkshirehathaway.com')) throw Error('No website')
    return {url:'https://www.berkshirehathaway.com/',contentType:'text/html',bytes:new TextEncoder().encode('<title>BERKSHIRE HATHAWAY INC.</title><p>Official Home Page</p>')}
  })
  try {
    const proposed = await enrichReaderRecord(db,'/tmp','company','berkshire',randomUUID(),2000,()=>{},()=>{},{fetch:request})
    expect(proposed.status).toBe('needs-match')
    if (!('matches' in proposed)) throw Error('Expected company matches')
    const match = proposed.matches.find(row => row.source === 'Wikidata')!
    expect(match.name).toBe('Berkshire Hathaway')
    expect(db.crm.get('companies','berkshire')!.domain).toBe('')
    const result = await enrichReaderRecord(db,'/tmp','company','berkshire',randomUUID(),2001,()=>{},()=>{},{selectionToken:match.token,fetch:request})
    expect(result.status).toBe('updated')
    expect(db.crm.get('companies','berkshire')).toMatchObject({name:'Berkshire Hathway',domain:'berkshirehathaway.com',description:'American conglomerate holding company',location:'Omaha',industry:'Conglomerate',logoAssetId})
    expect(db.crm.get('companies','berkshire')!.urls).toContain('https://www.linkedin.com/company/berkshirehathaway/')
    expect(db.crm.get('companies','berkshire')!.urls).toContain('https://www.berkshirehathaway.com/')
    expect(result.sources).toContainEqual(expect.objectContaining({provider:'Wikidata',url:'https://www.wikidata.org/wiki/Q1'}))
  } finally { db.close() }
})
it('fills a reviewed first-party Colossus match while keeping saved links and personal details', async () => {
  const db = openWorldDb(':memory:')
  db.putSettings({ T0:0,yPerYear:12,stepsPerYear:600,physicsSeed:42,qualityTier:'auto',firstRunComplete:true,lastBackupAt:null,autoBackupEnabled:false,createdAt:1,schemaVersion:1 })
  const logoAssetId = 'crm-avatar-' + 'b'.repeat(64)
  db.putAssetMeta({id:logoAssetId,kind:'image',mime:'image/png',bytes:1,createdAt:1,nodeId:null})
  db.crm.command({requestId:randomUUID(),operation:'create',collection:'companies',record:{id:'colossus',name:'Colossus',description:'My conference notes',location:'My saved location',urls:['linkedin.com/company/colossuscompute'],logoAssetId}})
  const request = vi.fn<typeof fetch>(async raw => Response.json(String(raw).includes('clearbit') ? [] : {search:[]}))
  network.fetch.mockImplementation(async (url:string) => {
    const domain = new URL(url).hostname.replace(/^www\./,'')
    const description = domain === 'colossuscompute.com' ? 'Space computing systems' : 'Business media and podcasts'
    return {url:'https://' + domain + '/',contentType:'text/html',bytes:new TextEncoder().encode(`<html><head><title>Colossus</title><meta property="og:site_name" content="Colossus"><meta name="description" content="${description}"></head><body><p>Colossus</p><a href="mailto:contact@${domain}">Contact</a></body></html>`)}
  })
  try {
    const proposed = await enrichReaderRecord(db,'/tmp','company','colossus',randomUUID(),2000,()=>{},()=>{},{fetch:request})
    if (!('matches' in proposed)) throw Error('Expected company matches')
    const selected = proposed.matches.find(match => match.domain === 'colossuscompute.com')!
    expect(selected.description).toBe('Space computing systems')
    expect(db.crm.get('companies','colossus')!.domain).toBe('')
    await enrichReaderRecord(db,'/tmp','company','colossus',randomUUID(),2001,()=>{},()=>{},{selectionToken:selected.token,fetch:request})
    const saved = db.crm.get('companies','colossus')!
    expect(saved).toMatchObject({domain:'colossuscompute.com',description:'My conference notes',location:'My saved location',emails:['contact@colossuscompute.com']})
    expect(saved.urls).toEqual(['linkedin.com/company/colossuscompute','https://colossuscompute.com/'])
  } finally {db.close()}
})

it('fills a contact from the open person profile, links a new employer and school once, and protects a manual title', async () => {
  const db = openWorldDb(':memory:')
  const blobs = await mkdtemp(join(tmpdir(), 'wv-contact-enrichment-'))
  const url = 'https://www.linkedin.com/in/test-observer/'
  const source = { url, title: 'Test Observer', text: 'Test Observer. Astrophysicist. Frontier Labs. Example University. Bay Area.',
    profile: { name: 'Test Observer', entityType: 'person', headline: 'Astrophysicist', location: 'Bay Area',
      affiliations: [{ kind: 'employment', organization: 'Frontier Labs', current: true, organizationUrl: 'https://www.linkedin.com/company/frontier-labs/', excerpt: 'Frontier Labs' },
        { kind: 'education', organization: 'Example University', excerpt: 'Example University' }] } }
  const run = (visibleProfile: unknown) => enrichReaderRecord(db, blobs, 'person', 'observer', randomUUID(), 2000, () => {}, () => {}, { visibleProfile })
  try {
    db.putSettings({T0:0,yPerYear:12,stepsPerYear:600,physicsSeed:42,qualityTier:'auto',firstRunComplete:true,lastBackupAt:null,autoBackupEnabled:false,createdAt:1,schemaVersion:1})
    db.crm.command({requestId:randomUUID(),operation:'create',collection:'people',record:{id:'observer',fullName:'Test Observer',jobTitle:'My saved title',urls:[url]}})
    await expect(run({...source,url:'https://www.linkedin.com/in/somebody-else/'})).rejects.toThrow('different contact')
    expect(db.crm.rows('candidates')).toHaveLength(0)
    const result = await run(source)
    expect(result.sources).toContainEqual({ provider:'Open profile', status:'Checked', url })
    expect(result.fields).toEqual(expect.arrayContaining(['affiliations','location']))
    const person = db.crm.get('people','observer')!
    expect(person).toMatchObject({jobTitle:'My saved title',location:'Bay Area'})
    expect(person.affiliations).toHaveLength(2)
    expect(person.companyIds).toHaveLength(1)
    expect(db.crm.get('companies',person.companyIds[0])?.name).toBe('Frontier Labs')
    expect(person.affiliations?.find(row => row.kind === 'education')?.evidence[0].url).toBe(url)
    expect((await run(source)).fields).toEqual([])
    expect(db.crm.get('people','observer')?.revision).toBe(person.revision)
    expect(db.crm.rows('companies')).toHaveLength(2)
    expect(network.fetch).not.toHaveBeenCalled()
  } finally { db.close(); await rm(blobs,{recursive:true,force:true}) }
})
