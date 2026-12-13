import { readerOrganization } from './readerOrganization.ts'
import { ReaderEvents, type ReaderCalendar } from './readerEvents.ts'
import { enrichReaderRecord } from './readerEnrichment.ts'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { WorldDb } from './worldDb.ts'
import type { ChangeBus } from './changes.ts'
import { memoryOriginAllowed } from './memoryHttp.ts'
import { CompanyMergeConflict, CrmError, SqliteCrmStore } from './crmStore.ts'
import { isCrmCollection, normalizePhone, validateCrmFilter } from '../src/crm/model.ts'
import { CRM_COLLECTIONS, type CrmCommand, type CrmListQuery, type CrmPerson } from '../src/crm/types.ts'
import { CrmProfileMedia } from './crmProfileMedia.ts'
import { companySuggestions } from './crmCompanySuggestions.ts'
import { discoverProfileWebsite } from './crmProfileDiscovery.ts'
import { CrmPhotoCoverage } from './crmPhotoCoverage.ts'
import { enrichLinkedOrganizations, OrganizationEnrichmentQueue } from './crmLinkedOrganizations.ts'
import { CompanyEnrichmentJobs } from './crmCompanyEnrichmentJobs.ts'
import { quickAddProfile } from './crmProfileQuickAdd.ts'
import { enrichWebsite } from './crmWebsiteEnrichment.ts'
import { CrmProfileCollection } from './crmProfileCollection.ts'
import { CrmProfileCapture } from './crmProfileCapture.ts'
import { previewNameDigest, previewUrlDigest } from './crmProfilePreviewIdentity.ts'
import { educationStatus, employmentStatus } from '../src/crm/affiliationStatus.ts'

const send = (res: ServerResponse, status: number, value: unknown) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)) }
function matchPreviewUrls(store: SqliteCrmStore, type: 'person' | 'company', digests: string[]) {
  if (digests.length > 64 || digests.some(value => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))) throw new CrmError('Choose visible profiles for this preview.')
  const wanted = new Set(digests)
  const matches = new Map<string, string | null>()
  for (const record of store.rows(type === 'person' ? 'people' : 'companies', false)) {
    if (record.mergedIntoId) continue
    const urls = [...record.urls, ...record.sourceRefs.filter(ref => ref.provider === 'profile-capture').map(ref => ref.url || ref.externalId)]
    for (const digest of new Set(urls.map(previewUrlDigest))) {
      if (wanted.has(digest)) matches.set(digest, matches.has(digest) ? null : record.id)
    }
  }
  const memberships = store.rows('memberships', false).filter(row => row.entityType === type)
  return Object.fromEntries([...matches].flatMap(([digest, recordId]) => recordId ? [[digest, {
    recordId, groupIds: memberships.filter(row => row.entityId === recordId).map(row => row.groupId),
  }]] : [])) as Record<string, { recordId: string; groupIds: string[] }>
}
function savedPreviewAffiliations(person: CrmPerson, nameDigest: string | null) {
  if (!nameDigest || !/^[a-f0-9]{64}$/.test(nameDigest)) throw new CrmError('Choose a named profile for this preview.')
  if (previewNameDigest(person.fullName || [person.firstName, person.lastName].filter(Boolean).join(' ')) !== nameDigest) return null
  const rows = person.affiliations || []
  const companies = [...new Set(rows.filter(row => row.kind === 'employment' && employmentStatus(row) === 'current').map(row => row.organization))]
  const schools = rows.filter(row => row.kind === 'education').map(row => ({ organization: row.organization, status: educationStatus(row) }))
  return { companies, schools }
}
async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []; let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) { size += chunk.length; if (size > 64 * 1024 * 1024) throw new CrmError('Import a CRM batch smaller than 64 MiB.', 413); chunks.push(chunk) }
  let value: unknown; try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new CrmError('The CRM request must contain valid JSON.') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CrmError('The CRM request must be an object.')
  return value as Record<string, unknown>
}
function queryFrom(url: URL): CrmListQuery {
  const params = url.searchParams, query: CrmListQuery = {}
  for (const key of ['q', 'groupId', 'entityId', 'status'] as const) if (params.has(key)) query[key] = params.get(key)!
  for (const key of ['limit', 'offset'] as const) if (params.has(key)) { const value = params.get(key)!; if (!/^\d+$/.test(value)) throw new CrmError('Choose an integer CRM page.'); query[key] = Number(value) }
  if (params.has('archived')) { if (!['true', 'false', '1', '0'].includes(params.get('archived')!)) throw new CrmError('Choose active or archived CRM records.'); query.archived = ['true', '1'].includes(params.get('archived')!) }
  if (params.get('includeActivity') === '1') query.includeActivity = true
  if (params.has('entityType')) { const value = params.get('entityType'); if (!['person', 'company', 'object'].includes(String(value))) throw new CrmError('Choose a supported CRM entity type.'); query.entityType = value as CrmListQuery['entityType'] }
  try { if (params.has('filter')) { const value: unknown = JSON.parse(params.get('filter')!); if (!validateCrmFilter(value)) throw new Error(); query.filter = value } if (params.has('sort')) query.sort = JSON.parse(params.get('sort')!) as CrmListQuery['sort'] } catch { throw new CrmError('The CRM filter or sort is invalid.') }
  return query
}

/** Parent routing retains account authentication; browser requests also require same-origin and x-wv-client. */
export function createCrmHttp(db: WorldDb, options: { calendar?: ReaderCalendar; store?: SqliteCrmStore; bus?: ChangeBus; now?: () => number; worldId?: string; workspaceDirectory?: string; blobDir?: string; profileMediaFetch?: typeof fetch; profileMediaLookup?: (host: string) => Promise<string[]> } = {}) {
  const directoryFingerprint = options.workspaceDirectory ? createHash('sha256').update(realpathSync(options.workspaceDirectory)).digest('hex') : undefined
  const store = options.store ?? new SqliteCrmStore(db, { bus: options.bus, now: options.now })
  const readerEvents = new ReaderEvents(store, options.calendar)
  if (options.bus) store.setChangeBus(options.bus)
  const media = options.blobDir ? new CrmProfileMedia({ db, store, blobDir: options.blobDir, now: options.now, fetch: options.profileMediaFetch, lookup: options.profileMediaLookup }) : null
  const photos = options.blobDir ? new CrmPhotoCoverage({ db, store, blobDir: options.blobDir, now: options.now, fetch: options.profileMediaFetch, lookup: options.profileMediaLookup }) : null
  const capture = options.blobDir ? new CrmProfileCapture({ db, store, blobDir: options.blobDir, now: options.now }) : null
  const collect = options.blobDir && capture ? new CrmProfileCollection({ db, capture, blobDir: options.blobDir, fetch: options.profileMediaFetch, lookup: options.profileMediaLookup }) : null
  const enrichOrganizations = (personId: string, requestId: unknown, authorize: () => void, offset = 0) => {
    if (!capture || !collect) throw new CrmError('Profile capture storage is unavailable.', 503)
    return enrichLinkedOrganizations({ store, capture, collect, media, fetch: options.profileMediaFetch }, personId, requestId, authorize, offset)
  }
  const organizationQueue = new OrganizationEnrichmentQueue()
  const companyJobs = capture && collect ? new CompanyEnrichmentJobs(db, { store, capture, collect, media, fetch: options.profileMediaFetch }, organizationQueue, options.now) : null
  const scheduleOrganizations = (personId: string, requestId: string, authorize?: () => void) => {
    const generation = db.getReplacementGeneration()
    const current = () => {
      authorize?.()
      if (generation !== db.getReplacementGeneration() || db.getKv('importInProgress') || !db.getSettings()?.firstRunComplete) throw new CrmError('Workspace changed during organization enrichment.', 409)
    }
    organizationQueue.enqueue(personId, async () => {
      let offset: number | null = 0
      do {
        current()
        const batch = await enrichOrganizations(personId, requestId, current, offset)
        offset = batch.nextOffset
      } while (offset !== null)
    })
  }
  return {
    store, photos, capture, media, organizationQueue, companyJobs,
    async quickAdd(draft: Awaited<ReturnType<CrmProfileCapture['stage']>>, requestId: string, groupId?: string, authorize?: () => void, companyChoice?: unknown) {
      if (!capture) throw new CrmError('Profile capture storage is unavailable.', 503)
      if (companyJobs && draft.profile.entityType === 'company') return companyJobs.duringCapture(requestId, authorize, async () => {
        const result = await quickAddProfile({ store, capture, media }, draft, requestId, groupId, authorize, undefined, companyChoice)
        if (result.recordId) companyJobs.enqueue(result.recordId, requestId, authorize)
        return result
      })
      const result = await quickAddProfile({ store, capture, media }, draft, requestId, groupId, authorize, undefined, companyChoice)
      if (result.recordId && draft.profile.entityType === 'person') scheduleOrganizations(result.recordId, requestId, authorize)
      return result
    },
    async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
      const url = new URL(req.url ?? '/', 'http://worldview.local'), pathname = url.pathname.replace(/\/$/, '')
      if (pathname !== '/api/crm' && !pathname.startsWith('/api/crm/')) return false
      try {
        if (!memoryOriginAllowed(req) || !req.headers['x-wv-client']) throw new CrmError('Open People in the authorized Worldview workspace.', 403)
        const parts = pathname.slice('/api/crm'.length).split('/').filter(Boolean).map(decodeURIComponent)
        if (['people', 'companies'].includes(parts[0]) && parts.length === 3 && parts[2] === 'events') {
          const generation = db.getReplacementGeneration(), type = parts[0] === 'companies' ? 'company' : 'person'
          const current = () => { if (generation !== db.getReplacementGeneration() || db.getKv('importInProgress')) throw new CrmError('The workspace changed. Reopen this record.', 409) }
          const record = store.get(parts[0] === 'companies' ? 'companies' : 'people', parts[1])
          if (!record || record.archivedAt !== null || record.mergedIntoId) throw new CrmError('This record is unavailable.', 404)
          const scope = {key: JSON.stringify(['app-events', generation, type, parts[1]]), type: type as 'company' | 'person', id: parts[1]}
          const now = options.now?.() ?? Date.now()
          if (req.method === 'GET') { const result = await readerEvents.suggestions(scope, now, url.searchParams.get('online') === 'true', current, { query: url.searchParams.get('query'), cursor: url.searchParams.get('cursor') }); current(); send(res, 200, result) }
          else if (req.method === 'POST') {
            const body = await readBody(req); current()
            if (typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.requestId) || typeof body.eventId !== 'string') throw new CrmError('Choose a current event.')
            readerEvents.link(scope, body.eventId, body.requestId, now, () => options.bus?.publish({v:1,from:'crm-events',change:{type:'kv',keys:['crm.v1']}}))
            send(res, 200, {ok:true})
          } else throw new CrmError('Choose a supported event action.', 405)
          current(); return true
        }
        if (req.method === 'GET' && parts[0] === 'mention-people' && parts.length === 1) { send(res, 200, store.mentionPeople(url.searchParams.get('profiles') === '1')); return true }
        if (req.method === 'GET' && parts[0] === 'company-suggestions' && parts.length === 1) { send(res, 200, await companySuggestions(store, url.searchParams.get('q') || '', url.searchParams.get('online') === 'true', options.profileMediaFetch)); return true }
        if (parts[0] === 'organization-enrichment' && parts.length === 1) {
          if (!companyJobs) throw new CrmError('Profile capture storage is unavailable in this workspace.', 503)
          if (req.method === 'GET') { companyJobs.wake(); send(res, 200, companyJobs.status()) }
          else if (req.method === 'POST') {
            const generation = db.getReplacementGeneration(), input = await readBody(req)
            if (generation !== db.getReplacementGeneration()) throw new CrmError('The workspace changed while this request was read.', 409)
            send(res, 202, companyJobs.start(input.requestId))
          } else throw new CrmError('Choose a supported company enrichment operation.', 405)
          return true
        }
        if (req.method === 'POST' && ['people', 'companies'].includes(parts[0]) && parts.length === 3 && parts[2] === 'enrich') {
          if (!options.blobDir) throw new CrmError('Profile storage is unavailable.', 503)
          const generation = db.getReplacementGeneration(), body = await readBody(req)
          const current = () => { if (generation !== db.getReplacementGeneration() || db.getKv('importInProgress')) throw new CrmError('The workspace changed. Try again.', 409) }
          const result = await enrichReaderRecord(db, options.blobDir, parts[0] === 'companies' ? 'company' : 'person', parts[1], body.requestId, options.now?.() ?? Date.now(), current, () => options.bus?.publish({ v: 1, from: 'crm-enrich', change: { type: 'kv', keys: ['crm.v1'] } }), { selectionToken: body.selectionToken, matchQuery: body.matchQuery, fetch: options.profileMediaFetch })
          send(res, 200, { ...result, record: store.get(parts[0] === 'companies' ? 'companies' : 'people', parts[1]) }); return true
        }
        if (req.method === 'POST' && parts[0] === 'people' && parts.length === 3 && parts[2] === 'enrich-organizations') {
          const generation = db.getReplacementGeneration(), body = await readBody(req)
          const current = () => { if (generation !== db.getReplacementGeneration() || db.getKv('importInProgress') || !db.getSettings()?.firstRunComplete) throw new CrmError('The workspace changed during enrichment.', 409) }
          send(res, 200, await enrichOrganizations(parts[1], body.requestId, current, body.offset === undefined ? 0 : Number(body.offset)))
          return true
        }
        if (parts[0] === 'profile-capture') {
          const native = req.headers['x-wv-client'] === 'desktop-profile-capture'
          if (native && (!directoryFingerprint || req.headers['x-wv-workspace-fingerprint'] !== directoryFingerprint)) throw new CrmError('The local service is serving a different workspace. Reopen the intended workspace in Worldview.', 409)
          if (!capture) throw new CrmError('Profile capture storage is unavailable in this workspace.', 503)
          if (req.method === 'GET' && parts.length === 1) {
            const integer = (key: string, fallback: number) => { const value = url.searchParams.get(key); if (value !== null && !/^\d+$/.test(value)) throw new CrmError('Choose a valid profile capture page.'); return value === null ? fallback : Number(value) }
            send(res, 200, capture.list({ offset: integer('offset', 0), limit: integer('limit', 20), ...(url.searchParams.has('status') ? { status: url.searchParams.get('status')! } : {}) }))
          } else if (req.method === 'GET' && parts.length === 2 && parts[1] === 'groups') {
            const type = url.searchParams.get('entityType')
            if (type !== 'person' && type !== 'company') throw new CrmError('Choose groups for a person or company.')
            const groups = store.rows('groups', false).filter(group => store.groupSupports(group, type)).map(({ id, name, emoji, icon }) => ({ id, name, emoji, ...(icon && { icon }) })).sort((a, b) => a.name.localeCompare(b.name))
            const digest = native && url.searchParams.get('sourceDigest')
            const existing = digest ? matchPreviewUrls(store, type, [digest])[digest] ?? null : null
            const person = type === 'person' && existing ? store.get('people', existing.recordId) : null
            const savedAffiliations = person && savedPreviewAffiliations(person, url.searchParams.get('nameDigest'))
            send(res, 200, { groups, workspaceToken: store.workspaceFingerprint(), ...(native && { existing }), ...(savedAffiliations && { savedAffiliations }) })
          } else if (req.method === 'GET' && parts.length === 2) send(res, 200, capture.detail(parts[1]))
          else if (req.method === 'POST') {
            const generation = db.getReplacementGeneration(), body = await readBody(req)
            if (generation !== db.getReplacementGeneration()) throw new CrmError('The workspace changed while this capture request was read.', 409)
            if (native && parts.length === 2 && parts[1] === 'visible-matches') {
              if (!Array.isArray(body.digests)) throw new CrmError('Choose visible profiles for this preview.')
              send(res, 200, { matches: matchPreviewUrls(store, 'person', body.digests), workspaceToken: store.workspaceFingerprint() })
            } else if (native && parts.length === 2 && parts[1] === 'screen-contact') {
              if (db.getKv('importInProgress') || !db.getSettings()?.firstRunComplete || body.workspaceToken !== store.workspaceFingerprint()) throw new CrmError('The workspace changed. Read the profile again.', 409)
              const { requestId, name, headline, url, phone: suppliedPhone = '' } = body
              const phone = typeof suppliedPhone === 'string' ? normalizePhone(suppliedPhone) : ''
              if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId) || typeof name !== 'string' || name.length > 120 ||
                  typeof headline !== 'string' || headline.length > 180 || typeof url !== 'string' || typeof suppliedPhone !== 'string' ||
                  suppliedPhone.trim() && (!/^\+?[\d.() -]{8,32}$/.test(suppliedPhone.trim()) || !/^\+?[0-9]{8,15}$/.test(phone)) ||
                  !name.trim() && !phone ||
                  url && !/^https:\/\/www\.(?:linkedin\.com\/in\/[a-z0-9][a-z0-9-]{2,98}|instagram\.com\/[a-z0-9_.]{1,30}\/)$/i.test(url)) throw new CrmError('Check the name or phone number before collecting this contact.')
              const id = 'screen-contact-' + requestId
              const request = { operation: 'create' as const, requestId: id, collection: 'people' as const,
                record: { id, fullName: name.trim(), jobTitle: headline.trim(), urls: url ? [url] : [], phones: phone ? [phone] : [] } }
              const people = store.rows('people', false).filter(person => !person.mergedIntoId)
              const urlDigest = url && previewUrlDigest(url)
              const sameUrl = urlDigest && people.some(person => [...person.urls,
                ...person.sourceRefs.filter(ref => ref.provider === 'profile-capture').map(ref => ref.url || ref.externalId)]
                .some(value => previewUrlDigest(value) === urlDigest))
              const phoneKey = (value: string) => normalizePhone(value).replace(/^\+/, '')
              const normalizedPhone = phoneKey(phone)
              const samePhone = normalizedPhone && people.some(person => person.phones.some(value => phoneKey(value) === normalizedPhone))
              const nameDigest = name.trim() && previewNameDigest(name)
              const possibleName = nameDigest && people.some(person =>
                previewNameDigest(person.fullName || [person.firstName, person.lastName].filter(Boolean).join(' ')) === nameDigest)
              if (store.get('people', id)) {
                store.command(request, 'desktop-screen-contact')
                send(res, 200, { status: 'saved' })
              } else if (sameUrl || samePhone) send(res, 200, { status: 'existing' })
              else if (possibleName) {
                send(res, 200, { status: 'possible-match', message: 'A contact with this name is already in People. Check that contact before collecting another.' })
              } else {
                store.command(request, 'desktop-screen-contact')
                send(res, 200, { status: 'saved' })
              }
            } else if (native && parts.length === 2 && ['review-fields','photo-only'].includes(parts[1])) {
              const authorize = () => {
                if (generation !== db.getReplacementGeneration() || db.getKv('importInProgress') || !db.getSettings()?.firstRunComplete || body.workspaceToken !== store.workspaceFingerprint()) throw new CrmError('The workspace changed. Read this profile again.', 409)
              }
              authorize()
              if (typeof body.requestId !== 'string' || !body.requestId.trim() || body.requestId.length > 100) throw new CrmError('Choose a current capture.')
              const requestId = 'desktop-' + parts[1] + ':' + body.requestId
              if (parts[1] === 'review-fields') {
                const draft = await capture.stage({ ...body, requestId }, {captureMethod:'desktop-capture',authorize})
                send(res, 200, { draftId: draft.id })
              } else {
                if (!media || typeof body.url !== 'string' || typeof body.name !== 'string' || !body.name.trim() || typeof body.photoUrl !== 'string') throw new CrmError('Choose a named portrait from a contact profile.')
                const digest = previewUrlDigest(body.url)
                const matched = matchPreviewUrls(store, 'person', [digest])[digest]
                const person = matched && store.get('people', matched.recordId)
                if (!person || previewNameDigest(person.fullName || [person.firstName,person.lastName].filter(Boolean).join(' ')) !== previewNameDigest(body.name)) {
                  send(res, 200, {status:'unmatched',message:'Add a contact with this name and profile URL before saving their photo.'})
                } else {
                  const status = await media.saveProfileImage('person', person.id, body.photoUrl, body.url, requestId, authorize)
                  send(res, 200, { status, message: status === 'saved' ? 'Contact photo saved.' : status === 'kept' ? 'This contact already has a saved photo.' : 'The visible portrait is unavailable.' })
                }
              }
            } else if (native && parts.length === 2 && parts[1] === 'organization') {
              const current = () => {
                if (generation !== db.getReplacementGeneration() || body.workspaceToken !== store.workspaceFingerprint() || db.getKv('importInProgress')) throw new CrmError('The workspace changed. Read the profile again.', 409)
              }
              current()
              const type: 'company' | 'person' = body.entityType === 'company' ? 'company' : 'person'
              const id = String(body.id || '')
              const now = options.now?.() ?? Date.now()
              const scope = { key: JSON.stringify([body.workspaceToken, generation, type, id]), id, type }
              const changed = () => options.bus?.publish({ v: 1, from: 'enki-record', change: { type: 'kv', keys: ['crm.v1'] } })
              readerOrganization(store, id, {}, now, changed, type)
              if (body.action === 'company-suggestions') { const result = await companySuggestions(store, body.query, body.online === true, options.profileMediaFetch); current(); send(res, 200, result) }
              else if (body.action === 'event-suggestions') send(res, 200, await readerEvents.suggestions(scope, now, body.online === true, current, { query: body.query, cursor: body.cursor }))
              else {
                let enrichment
                if (body.action === 'link-event') {
                  if (typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.requestId)) throw new CrmError('Choose a current event.')
                  readerEvents.link(scope, String(body.eventId), body.requestId, now, changed)
                }
                if (body.action === 'enrich') enrichment = await enrichReaderRecord(db, options.blobDir!, type, id, body.requestId, now, current, changed, { visibleProfile: body.visibleProfile, selectionToken: body.selectionToken, matchQuery: body.matchQuery, fetch: options.profileMediaFetch })
                current()
                send(res, 200, { ...readerOrganization(store, id, body.action === 'link-event' || enrichment ? {} : body, now, changed, type), ...(enrichment ? { enrichment } : {}) })
              }
            } else if (parts.length === 2 && parts[1] === 'discover') send(res, 200, await discoverProfileWebsite(body, options.profileMediaFetch))
            else if (parts.length === 2 && parts[1] === 'quick-add') {
              if (typeof body.requestId !== 'string' || !body.requestId.trim() || body.requestId.length > 100 ||
                body.groupId !== undefined && (typeof body.groupId !== 'string' || !body.groupId.trim())) throw new CrmError('Choose a valid capture and destination group.')
              const authorize = () => {
                if (generation !== db.getReplacementGeneration() || db.getKv('importInProgress') || !db.getSettings()?.firstRunComplete || native && body.workspaceToken !== store.workspaceFingerprint()) throw new CrmError('The workspace changed. Read the profile again before saving.', 409)
              }
              const requestId = 'desktop:' + body.requestId
              const draft = await capture.stage({ ...body, requestId }, { captureMethod: 'desktop-capture', authorize })
              const result = await this.quickAdd(draft, requestId, body.groupId as string | undefined, authorize, body.companyChoice)
              send(res, 200, { ...result, draftId: draft.id })
            }
            else if (parts.length === 2 && parts[1] === 'from-url') send(res, 200, await collect!.fromUrl(body))
            else if (parts.length === 2 && parts[1] === 'enrich-url') {
              const authorize = () => { if (generation !== db.getReplacementGeneration() || db.getKv('importInProgress')) throw new CrmError('The workspace changed during enrichment.', 409) }
              const applyWebsite = () => enrichWebsite({ collect: collect!, capture, store, media, fetch: options.profileMediaFetch }, body, authorize)
              const result = body.type === 'company' && companyJobs ? await companyJobs.duringCapture(String(body.requestId), authorize, applyWebsite) : await applyWebsite()
              if ('recordId' in result && result.recordId && body.type === 'person') scheduleOrganizations(result.recordId, String(body.requestId), authorize)
              if ('recordId' in result && result.recordId && body.type === 'company') companyJobs?.enqueue(result.recordId, String(body.requestId))
              send(res, 200, result)
            } else if (parts.length === 2 && parts[1] === 'scan-saved') send(res, 200, await collect!.scanSaved(body))
            else if (parts.length === 1) send(res, 200, await capture.stage(body))
            else if (parts.length === 3 && parts[2] === 'apply') {
              const result = await capture.apply(parts[1], body)
              if (result.draft.profile.entityType === 'person' && Array.isArray(body.fields) && body.fields.includes('affiliations')) scheduleOrganizations(result.record.id, String(body.requestId))
              if (result.draft.profile.entityType === 'company') companyJobs?.enqueue(result.record.id, String(body.requestId))
              send(res, 200, result)
            }
            else if (parts.length === 3 && parts[2] === 'dismiss') send(res, 200, capture.dismiss(parts[1], body))
            else throw new CrmError('Choose a supported profile capture operation.', 405)
          } else throw new CrmError('Choose a supported profile capture operation.', 405)
          return true
        }
        if (parts[0] === 'photo-coverage' && parts.length === 1 && req.method === 'GET') {
          if (!photos) throw new CrmError('Photo original auditing is unavailable in this workspace.', 503)
          const integer = (key: string, fallback: number) => { const value = url.searchParams.get(key); if (value !== null && !/^\d+$/.test(value)) throw new CrmError('Choose a valid photo coverage page.'); return value === null ? fallback : Number(value) }
          send(res, 200, await photos.inspect({ offset: integer('offset', 0), limit: integer('limit', 500), ...(url.searchParams.has('status') ? { status: url.searchParams.get('status')! } : {}) })); return true
        }
        if (parts[0] === 'profile-media') {
          if (!media) throw new CrmError('Profile image downloads are unavailable in this workspace.', 503)
          if (req.method === 'GET' && parts.length === 2 && parts[1] !== 'populate') send(res, 200, await media.inspect(parts[1], url.searchParams.get('discover') === 'true', url.searchParams.get('sourceUrl') || undefined))
          else if (req.method === 'POST' && parts.length === 2) {
            const generation = db.getReplacementGeneration(), body = await readBody(req)
            if (generation !== db.getReplacementGeneration()) throw new CrmError('The workspace changed while this request was read.', 409)
            send(res, 200, parts[1] === 'populate' ? await media.populate(body) : await media.populatePerson(parts[1], body))
          } else throw new CrmError('Choose a supported profile media operation.', 405)
          return true
        }
        if (req.method === 'GET') {
          if (!parts.length || parts[0] === 'status') send(res, 200, store.status())
          else if (parts[0] === 'collections') send(res, 200, { collections: CRM_COLLECTIONS, maxPageSize: 500 })
          else if (parts[0] === 'company-merge-impact' && parts.length === 1) send(res, 200, store.companyMergeImpact(url.searchParams.getAll('duplicate')))
          else if (parts[0] === 'duplicates') send(res, 200, { revision: store.revision(), duplicates: store.duplicates() })
          else if (parts[0] === 'snapshot' || parts[0] === 'export') { res.setHeader('content-disposition', 'attachment; filename="Worldview-people.json"'); send(res, 200, store.portableSnapshot() ?? { schemaVersion: 1, revision: 0, ...Object.fromEntries(CRM_COLLECTIONS.map((key) => [key, []])) }) }
          else if (isCrmCollection(parts[0]) && parts.length === 1) send(res, 200, store.list(parts[0], queryFrom(url)))
          else if (isCrmCollection(parts[0]) && parts.length === 2) send(res, 200, store.detail(parts[0], parts[1]))
          else throw new CrmError('This CRM view is unavailable.', 404)
        } else if (req.method === 'POST' && parts[0] === 'command' && parts.length === 1) {
          const generation = db.getReplacementGeneration(), body = await readBody(req)
          if (generation !== db.getReplacementGeneration()) throw new CrmError('The workspace changed while the edit was being read. Refresh People and retry.', 409)
          send(res, 200, store.command(body as CrmCommand))
        } else { res.setHeader('Allow', 'GET, POST'); throw new CrmError('Choose a supported CRM operation.', 405) }
      } catch (error) {
        const status = error instanceof CrmError ? error.status : error instanceof URIError ? 400 : 400
        send(res, status, { ...(error instanceof CompanyMergeConflict ? { code: 'stale_company_merge', companies: error.companies } : {}), error: error instanceof Error ? error.message : 'This CRM operation could not be completed.' })
      }
      return true
    },
  }
}
export const createCrmService = createCrmHttp
