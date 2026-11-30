import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openWorldDb, type WorldDb } from '../../server/worldDb.ts'
import { SqliteCrmStore } from '../../server/crmStore.ts'
import { readerOrganization } from '../../server/readerOrganization.ts'
import type { CrmCollection } from '../../src/crm/types.ts'

let db: WorldDb, store: SqliteCrmStore
beforeEach(() => { db = openWorldDb(':memory:'); db.putSettings({ T0: 0, yPerYear: 12, stepsPerYear: 600, physicsSeed: 42, qualityTier: 'auto', firstRunComplete: true, lastBackupAt: null, autoBackupEnabled: false, createdAt: 1, schemaVersion: 1 }); store = new SqliteCrmStore(db, { now: () => 2000 }) })
afterEach(() => db.close())
const create = (collection: CrmCollection, record: Record<string, unknown>) => store.command({ requestId: randomUUID(), operation: 'create', collection, record })
it('changes one school without renaming its shared organization and preserves the rest of the record', () => {
  create('companies', { id: 'berkeley', name: 'Berkeley' }); create('companies', { id: 'columbia', name: 'Columbia' })
  create('people', { id: 'ada', fullName: 'Ada', emails: ['ada@example.org'], affiliations: [{ id: 'school', kind: 'education', organization: 'Berkeley', organizationId: 'berkeley', degree: 'BA', evidence: [], organizationLogoUrl: 'https://berkeley.edu/logo.png' }] })
  const revision = store.get('people', 'ada')!.revision
  readerOrganization(store, 'ada', { action: 'affiliation', requestId: randomUUID(), revision, affiliationId: 'school', kind: 'education', organization: 'Columbia' }, 2000, () => {}, 'person')
  const person = store.get('people', 'ada')!
  expect(person.emails).toEqual(['ada@example.org'])
  expect(person.affiliations).toEqual([expect.objectContaining({ id: 'school', organization: 'Columbia', organizationId: 'columbia', degree: 'BA' })])
  expect(person.affiliations![0].organizationLogoUrl).toBeUndefined()
  expect(store.get('companies', 'berkeley')!.name).toBe('Berkeley')
  expect(() => readerOrganization(store, 'ada', { action: 'affiliation', requestId: randomUUID(), revision, affiliationId: 'school', kind: 'education', organization: 'Other' }, 2000, () => {}, 'person')).toThrow()
})
it('adds and links a current company with a repeatable request identity', () => {
  create('companies', { id: 'lab', name: 'Research Lab' }); create('people', { id: 'ada', fullName: 'Ada' })
  const input = { action: 'affiliation', requestId: randomUUID(), revision: store.get('people', 'ada')!.revision, kind: 'employment', organization: 'Research Lab' }
  readerOrganization(store, 'ada', input, 2000, () => {}, 'person')
  readerOrganization(store, 'ada', input, 2000, () => {}, 'person')
  expect(store.get('people', 'ada')!.companyIds).toEqual(['lab'])
  expect(store.get('people', 'ada')!.affiliations).toHaveLength(1)
})

it('retains Markdown notes and interaction context from the floating CRM editor', () => {
  create('people', { id: 'ada', fullName: 'Ada' })
  const body = '**Investment thesis**\n\n- Infrastructure\n- [Source](https://example.org/)'
  readerOrganization(store, 'ada', { action: 'note', requestId: randomUUID(), body, bodyFormat: 'markdown' }, 2000, () => {}, 'person')
  readerOrganization(store, 'ada', { action: 'interaction', requestId: randomUUID(), title: 'Research call', date: null, body, bodyFormat: 'markdown', kind: 'call' }, 2000, () => {}, 'person')
  expect(store.rows('notes')[0]).toMatchObject({ body, bodyFormat: 'markdown', entityRefs: [{ type: 'person', id: 'ada' }] })
  expect(store.rows('interactions')[0]).toMatchObject({ body, bodyFormat: 'markdown', personIds: ['ada'] })
  expect(() => readerOrganization(store, 'ada', { action: 'interaction', requestId: randomUUID(), title: 'Too long', date: null, body: 'x'.repeat(12001) }, 2000, () => {}, 'person')).toThrow('12,000')
})

it('uses the selected company identity and reuses a saved domain rather than creating duplicates', () => {
  create('companies', { id: 'core', name: 'Core Automation', domain: 'coreauto.com' }); create('people', { id: 'ada', fullName: 'Ada' })
  readerOrganization(store, 'ada', { action: 'affiliation', requestId: randomUUID(), revision: store.get('people', 'ada')!.revision, kind: 'employment', organization: 'Coreauto', organizationUrl: 'https://coreauto.com' }, 2000, () => {}, 'person')
  expect(store.get('people', 'ada')!.companyIds).toEqual(['core'])
  expect(store.rows('companies')).toHaveLength(1)
})
it('creates an online-selected company only on save and links the contact with a repeatable receipt', () => {
  create('people', { id: 'ada', fullName: 'Ada' })
  const input = { action: 'affiliation', requestId: randomUUID(), revision: store.get('people', 'ada')!.revision, kind: 'employment', organization: 'Core Automation', organizationUrl: 'https://coreauto.com' }
  readerOrganization(store, 'ada', input, 2000, () => {}, 'person')
  readerOrganization(store, 'ada', input, 2000, () => {}, 'person')
  expect(store.rows('companies')).toHaveLength(1)
  expect(store.get('people', 'ada')!.affiliations![0]).toMatchObject({ organizationId: store.rows('companies')[0].id, organizationUrl: 'https://coreauto.com', current: true })
})

it('removes one duplicate work entry, preserves the shared company, and supports scoped undo', () => {
  create('companies', { id: 'core', name: 'Core Automation' })
  create('people', { id: 'ada', fullName: 'Ada', companyIds: ['core'], affiliations: [{ id: 'work1', kind: 'employment', organization: 'Core Automation', organizationId: 'core', current: true, evidence: [] }, { id: 'work2', kind: 'employment', organization: 'Core Automation', organizationId: 'core', current: true, evidence: [] }] })
  const input = { action: 'remove-affiliation', affiliationId: 'work2', requestId: randomUUID(), revision: store.get('people', 'ada')!.revision }
  const result = readerOrganization(store, 'ada', input, 2000, () => {}, 'person')
  readerOrganization(store, 'ada', input, 2000, () => {}, 'person')
  expect(store.get('people', 'ada')!.affiliations!.map(role => role.id)).toEqual(['work1'])
  expect(store.get('people', 'ada')!.companyIds).toEqual(['core'])
  expect(store.get('companies', 'core')!.archivedAt).toBeNull()
  const undo = result.undo as Record<string, unknown>
  readerOrganization(store, 'ada', { ...undo, requestId: randomUUID() }, 2000, () => {}, 'person')
  expect(store.get('people', 'ada')!.affiliations).toHaveLength(2)
})
it('does not let a stale undo overwrite newer work', () => {
  create('companies', { id: 'core', name: 'Core Automation' })
  create('people', { id: 'ada', fullName: 'Ada', companyIds: ['core'], affiliations: [{ id: 'work1', kind: 'employment', organization: 'Core Automation', organizationId: 'core', current: true, evidence: [] }] })
  const result = readerOrganization(store, 'ada', { action: 'remove-affiliation', affiliationId: 'work1', requestId: randomUUID(), revision: store.get('people', 'ada')!.revision }, 2000, () => {}, 'person')
  expect(store.get('people', 'ada')!.companyIds).toEqual([])
  store.command({ requestId: randomUUID(), operation: 'update', collection: 'people', id: 'ada', expectedRecordRevision: store.get('people', 'ada')!.revision, patch: { jobTitle: 'New role' } })
  expect(() => readerOrganization(store, 'ada', { ...(result.undo as object), requestId: randomUUID() }, 2000, () => {}, 'person')).toThrow()
  expect(store.get('people', 'ada')!.jobTitle).toBe('New role')
})
it('trashes and restores company records without deleting contacts or their history', () => {
  create('companies', { id: 'core', name: 'Core Automation' }); create('people', { id: 'ada', fullName: 'Ada', companyIds: ['core'] })
  const input = { action: 'trash-record', requestId: randomUUID(), revision: store.get('companies', 'core')!.revision }
  const result = readerOrganization(store, 'core', input, 2000, () => {}, 'company')
  expect(result.deleted).toBe(true)
  readerOrganization(store, 'core', input, 2000, () => {}, 'company')
  expect(store.list('companies').rows).toHaveLength(0)
  expect(store.get('people', 'ada')!.archivedAt).toBeNull()
  readerOrganization(store, 'core', { action: 'restore-record', requestId: randomUUID(), revision: store.get('companies', 'core')!.revision }, 2000, () => {}, 'company')
  expect(store.list('companies').rows).toHaveLength(1)
})
it('deletes only activities owned by the open record and makes them recoverable', () => {
  create('people', { id: 'ada', fullName: 'Ada' }); create('people', { id: 'other', fullName: 'Other' })
  create('notes', { id: 'note', body: 'Important context', entityRefs: [{ type: 'person', id: 'ada' }] })
  const request = { action: 'delete-activity', collection: 'notes', activityId: 'note', revision: store.get('notes', 'note')!.revision, requestId: randomUUID() }
  expect(() => readerOrganization(store, 'other', request, 2000, () => {}, 'person')).toThrow('does not belong')
  const result = readerOrganization(store, 'ada', request, 2000, () => {}, 'person')
  expect(store.list('notes').rows).toHaveLength(0)
  readerOrganization(store, 'ada', { ...(result.undo as object), requestId: randomUUID() }, 2000, () => {}, 'person')
  expect(store.get('notes', 'note')!.body).toBe('Important context')
  expect(store.get('notes', 'note')!.archivedAt).toBeNull()
})

it('reviews a captured headline alongside saved education and confirms only the school name', () => {
  const headline = 'Designer | Columbia SEAS'
  const url = 'https://www.linkedin.com/in/ada/'
  const confirmed = { id: 'toronto', kind: 'education', organization: 'University of Toronto', degree: 'BA', evidence: [] }
  create('people', { id: 'ada', fullName: 'Ada', profileCaptureIds: ['source'], affiliations: [confirmed] })
  create('candidates', { id: 'source', kind: 'person', provider: 'profile-capture', status: 'accepted', targetId: 'ada', profileCapture: { profile: { entityType: 'person', headline }, source: { url } } })
  const { educationSuggestions } = store.detail('people', 'ada').related
  expect(educationSuggestions).toEqual([expect.objectContaining({ organization: 'Columbia SEAS', excerpt: headline, url })])
  expect(store.get('people', 'ada')?.affiliations).toEqual([confirmed])
  const input = { action: 'review-education', decision: 'confirm', suggestionId: educationSuggestions[0].id, revision: 1, requestId: randomUUID() }
  const review = () => readerOrganization(store, 'ada', input, 2000, () => {}, 'person')
  review(); review()
  expect(store.get('people', 'ada')?.affiliations).toEqual([confirmed, {
    id: expect.any(String), kind: 'education', organization: 'Columbia SEAS',
    evidence: [{ label: 'Confirmed by you from captured profile headline', excerpt: headline, url }],
  }])
  expect(store.detail('people', 'ada').educationSuggestions).toEqual([])
})

it('keeps a dismissed clue personal and dismissed across an alias change and snapshot restore', () => {
  for (const id of ['ada', 'grace']) create('people', { id, jobTitle: 'Student at UofT' })
  const clue = store.detail('people', 'ada').educationSuggestions[0]
  expect(clue.organization).toBe('UofT')
  const review = { operation: 'review_education', decision: 'dismiss', id: 'ada', suggestionId: clue.id }
  expect(() => store.command({ ...review, expectedRecordRevision: 0, requestId: randomUUID() })).toThrow('changed')
  store.command({ ...review, expectedRecordRevision: 1, requestId: randomUUID() })
  store.command({ operation: 'update', collection: 'people', id: 'ada', expectedRecordRevision: 2, patch: { jobTitle: 'Physics | University of Toronto' }, requestId: randomUUID() })
  store.restoreSnapshot(store.getSnapshot())
  expect(store.detail('people', 'ada').educationSuggestions).toEqual([])
  expect(store.detail('people', 'grace').educationSuggestions).toHaveLength(1)
  store.command({ operation: 'update', collection: 'people', id: 'ada', expectedRecordRevision: 3, patch: { affiliations: [{id: 'explicit', kind: 'education', organization: 'University of Toronto', evidence: []}] }, requestId: randomUUID() })
  expect(store.detail('people', 'ada').record).toMatchObject({ affiliations: [{ id: 'explicit' }] })
})

it('ignores employment prose and a capture accepted for a different person', () => {
  create('people', { id: 'ada', jobTitle: 'University of Toronto researcher | Engineer at Columbia University', profileCaptureIds: ['someone'] })
  create('candidates', { id: 'someone', kind: 'person', provider: 'profile-capture', status: 'accepted', targetId: 'another', profileCapture: { profile: {entityType: 'person', headline: 'UofT'} } })
  expect(store.detail('people', 'ada').educationSuggestions).toEqual([])
})

it('shows the expanded current title once and edits or removes the whole equivalent group', () => {
  create('companies', { id:'tml', name:'Thinking Machines Lab' })
  const role = { organization:'Thinking Machines Lab', organizationId:'tml', kind:'employment', current:true, evidence:[] }
  create('people', { id:'example', fullName:'Example', affiliations:[
    {...role,id:'short',role:'Co-Founder & CEO'}, {...role,id:'long',role:'Co-Founder and Chief Executive Officer'},
    {...role,id:'interim',role:'Interim CEO'}, {...role,id:'ended',role:'CEO',current:false,endDate:'2020'},
  ] })
  const call = (input:Record<string,unknown>) => readerOrganization(store,'example',input,2000,()=>{},'person')
  const revision = () => store.get('people','example')!.revision
  expect(call({}).affiliations).toEqual([expect.objectContaining({id:'short',role:'Co-Founder and Chief Executive Officer'}),
    expect.objectContaining({id:'interim'}),expect.objectContaining({id:'ended'})])
  call({action:'affiliation',affiliationId:'short',kind:'employment',organization:'Another Lab',requestId:randomUUID(),revision:revision()})
  expect(store.get('people','example')!.affiliations!.map(row=>row.organization)).toEqual(['Another Lab','Another Lab','Thinking Machines Lab','Thinking Machines Lab'])
  const result = call({action:'remove-affiliation',affiliationId:'short',requestId:randomUUID(),revision:revision()})
  expect(store.get('people','example')!.affiliations!.map(row=>row.id)).toEqual(['interim','ended'])
  call({...result.undo as object,requestId:randomUUID()})
  expect(store.get('people','example')!.affiliations).toHaveLength(4)
})
