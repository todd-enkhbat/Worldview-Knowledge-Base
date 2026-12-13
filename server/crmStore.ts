import { WRITING_KV } from '../src/writing/types.ts'
import { mentionedPeople } from '../src/writing/crmMentionModel.ts'
import { calendarInteraction, confirmedAttendees } from '../src/crm/calendarDate.ts'
import { createHash, randomUUID } from 'node:crypto'
import { institutionGroup, reconcileAffiliationGroups } from './crmAffiliationGroups.ts'
import { googleContactDetails } from './crmGoogleContact.ts'
import { CrmOrganizations, organizationUrlKey } from './crmOrganizations.ts'
import { educationSuggestions, schoolDismissalKey } from './crmEducationReview.ts'
import { retainedCompanyDomain } from './crmCompanySourceEvidence.ts'
import type { SQLInputValue } from 'node:sqlite'
import type { WorldDb } from './worldDb.ts'
import type { ChangeBus } from './changes.ts'
import { createCrmRecord, displayPerson, crmFieldValue, decodeCrm, duplicatePeople, emptyCrm, isCrmCollection, matchCrmFilter, normalizeEmail, normalizeProfileUrl, renderCrmTemplate, validateCrmFilter, validateCrmRow, validEntityRef } from '../src/crm/model.ts'
import { CRM_COLLECTIONS, type CrmCollection, type CrmCollectionMap, type CrmCommand, type CrmCommandResult, type CrmEntityRef, type CrmIntroductionPath, type CrmEntityType, type CrmField, type CrmFieldValue, type CrmFilter, type CrmInteraction, type CrmListQuery, type CrmPage, type CrmPerson, type CrmProposal, type CrmRow, type CrmSnapshot, type CrmSourceRef } from '../src/crm/types.ts'

type SqlRow = Record<string, SQLInputValue>
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const stable = (value: unknown): string => JSON.stringify(value, (_key, part) => object(part) ? Object.fromEntries(Object.keys(part).sort().map((key) => [key, part[key]])) : part)
const hash = (value: unknown) => createHash('sha256').update(stable(value)).digest('hex')
const importedContent = (row: CrmRow): unknown => row.raw ?? Object.fromEntries(Object.entries(row).filter(([key]) => !['id', 'revision', 'createdAt', 'updatedAt', 'archivedAt'].includes(key)))
const compatibleGroup = (group: CrmCollectionMap['groups'], type: CrmEntityType) => group.entityType === type || Array.isArray(group.entityTypes) && group.entityTypes.includes(type)
const sourceKey = (ref: CrmSourceRef) => JSON.stringify([ref.provider, ref.accountId, ref.externalId])
const entityCollection = (type: CrmEntityType): 'people' | 'companies' | 'objects' => type === 'person' ? 'people' : type === 'company' ? 'companies' : 'objects'
const unique = <T>(rows: T[], identity = (value: T) => stable(value)): T[] => [...new Map(rows.map((row) => [identity(row), row])).values()]
const firstUnique = <T>(rows: T[], identity: (value: T) => string): T[] => { const seen = new Set<string>(); return rows.filter(row => { const key = identity(row); if (seen.has(key)) return false; seen.add(key); return true }) }
const readBody = <T>(row: SqlRow | undefined): T | undefined => row ? JSON.parse(String(row.body)) as T : undefined
export class CrmError extends Error { readonly status: number; constructor(message: string, status = 400) { super(message); this.status = status } }
export class CompanyMergeConflict extends CrmError {
  readonly companies: CrmCollectionMap['companies'][]
  constructor(companies: CrmCollectionMap['companies'][]) {
    super('A company changed before merging. Compare the latest details.', 409)
    this.companies = companies
  }
}
const check = (condition: unknown, message: string, status = 400): void => { if (!condition) throw new CrmError(message, status) }
export interface CrmConnectorBatch { provider: string; accountId: string; name: string; originalAssetIds: string[]; candidates: Record<string, unknown>[]; counts: Record<string, number>; errors: string[] }
export interface CrmStoreOptions { bus?: ChangeBus; now?: () => number; authorizeProposal?: (proposal: CrmProposal) => void }
interface MentionedDocument { id: string; title: string; updatedAt: number }
interface Change { collection: CrmCollection; id: string; before: CrmRow | null; after: CrmRow }

/** Authoritative per-record SQLite rows. A portable snapshot is materialized only for backup/export. */
export class SqliteCrmStore {
  readonly world: WorldDb
  private readonly options: CrmStoreOptions
  private proposalAuthorizer: ((proposal: CrmProposal) => void) | undefined
  private onCompanyForEnrichment?: (id: string, requestId: string) => void
  private writingMentions?: { revision: number | null; generation: number; byPerson: Map<string, MentionedDocument[]> }
  constructor(world: WorldDb, options: CrmStoreOptions = {}) {
    this.world = world; this.options = options; this.proposalAuthorizer = options.authorizeProposal
    world.db.exec(`CREATE TABLE IF NOT EXISTS crm_state (key TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS crm_rows (collection TEXT NOT NULL, id TEXT NOT NULL, ord INTEGER NOT NULL, version INTEGER NOT NULL, archived INTEGER NOT NULL, group_id TEXT, entity_id TEXT, search TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(collection,id));
      CREATE INDEX IF NOT EXISTS crm_rows_page ON crm_rows(collection,archived,ord,id);
      CREATE INDEX IF NOT EXISTS crm_rows_group ON crm_rows(collection,group_id,entity_id,archived);
      CREATE TABLE IF NOT EXISTS crm_sources (collection TEXT NOT NULL, provider TEXT NOT NULL, account_id TEXT NOT NULL, external_id TEXT NOT NULL, record_id TEXT NOT NULL, PRIMARY KEY(collection,provider,account_id,external_id,record_id));
      CREATE INDEX IF NOT EXISTS crm_source_lookup ON crm_sources(collection,provider,account_id,external_id);
      CREATE TABLE IF NOT EXISTS crm_command_receipts (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS crm_organization_work (company_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, run_id TEXT, state TEXT NOT NULL, priority INTEGER NOT NULL, complete INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, lease TEXT, expires_at INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS crm_organization_pending ON crm_organization_work(state,priority,expires_at);`)
    world.db.prepare("INSERT OR IGNORE INTO crm_state VALUES('device',?)").run(JSON.stringify({ id: randomUUID() }))
  }
  setProposalAuthorizer(authorize: (proposal: CrmProposal) => void) { this.proposalAuthorizer = authorize }
  setCompanyEnrichmentHook(hook?: (id: string, requestId: string) => void) { this.onCompanyForEnrichment = hook }
  setChangeBus(bus: ChangeBus) { this.options.bus = bus }
  getSnapshot(): CrmSnapshot | undefined { return this.portableSnapshot() }
  restoreSnapshot(value: unknown): void { this.replaceSnapshot(value) }
  private now() { return this.options.now?.() ?? Date.now() }
  revision(): number { return Number((readBody<{ revision: number }>(this.world.db.prepare("SELECT body FROM crm_state WHERE key='head'").get() as SqlRow | undefined))?.revision ?? 0) }
  hasData(): boolean { return !!this.world.db.prepare("SELECT 1 FROM crm_state WHERE key='head'").get() }
  get<K extends CrmCollection>(collection: K, id: string): CrmCollectionMap[K] | undefined { return readBody(this.world.db.prepare('SELECT body FROM crm_rows WHERE collection=? AND id=?').get(collection, id) as SqlRow | undefined) }
  rows<K extends CrmCollection>(collection: K, archived = true): CrmCollectionMap[K][] { return (this.world.db.prepare(`SELECT body FROM crm_rows WHERE collection=?${archived ? '' : ' AND archived=0'} ORDER BY ord,id`).all(collection) as SqlRow[]).map((row) => readBody<CrmCollectionMap[K]>(row)!) }
  findBySource<K extends CrmCollection>(collection: K, source: CrmSourceRef): CrmCollectionMap[K][] { return (this.world.db.prepare('SELECT r.body FROM crm_sources s JOIN crm_rows r ON r.collection=s.collection AND r.id=s.record_id WHERE s.collection=? AND s.provider=? AND s.account_id=? AND s.external_id=? ORDER BY r.ord,r.id').all(collection, source.provider, source.accountId, source.externalId) as SqlRow[]).map((row) => readBody<CrmCollectionMap[K]>(row)!) }
  private put<K extends CrmCollection>(collection: K, input: CrmCollectionMap[K]): CrmCollectionMap[K] {
    const row = validateCrmRow(collection, input), prior = this.world.db.prepare('SELECT ord FROM crm_rows WHERE collection=? AND id=?').get(collection, row.id) as SqlRow | undefined
    const order = prior ? Number(prior.ord) : Number((this.world.db.prepare('SELECT COALESCE(MAX(ord),-1)+1 AS n FROM crm_rows WHERE collection=?').get(collection) as SqlRow).n)
    const record = row as unknown as Record<string, unknown>, affiliationText = Array.isArray(record.affiliations) ? record.affiliations.filter(object).flatMap(value => ['organization', 'role', 'degree', 'field'].map(key => typeof value[key] === 'string' ? value[key] : '')).join(' ') : '', values = [...['fullName', 'firstName', 'lastName', 'name', 'title', 'description', 'jobTitle', 'tagline', 'location', 'domain', 'body', 'emails', 'phones', 'urls', 'tags'].map((key) => typeof record[key] === 'string' ? record[key] : Array.isArray(record[key]) ? record[key].join(' ') : ''), affiliationText].join(' ').normalize('NFKC').toLocaleLowerCase('en')
    this.world.db.prepare('INSERT INTO crm_rows VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(collection,id) DO UPDATE SET version=excluded.version,archived=excluded.archived,group_id=excluded.group_id,entity_id=excluded.entity_id,search=excluded.search,body=excluded.body').run(collection, row.id, order, row.revision, row.archivedAt === null ? 0 : 1, typeof record.groupId === 'string' ? record.groupId : null, typeof record.entityId === 'string' ? record.entityId : null, values, JSON.stringify(row))
    this.world.db.prepare('DELETE FROM crm_sources WHERE collection=? AND record_id=?').run(collection, row.id)
    for (const ref of unique(row.sourceRefs, sourceKey)) this.world.db.prepare('INSERT INTO crm_sources VALUES(?,?,?,?,?)').run(collection, ref.provider, ref.accountId, ref.externalId, row.id)
    return row
  }
  /** Caller owns the surrounding WorldDb transaction, matching corpus restore hooks. */
  replaceSnapshot(value: unknown): void { const snapshot = decodeCrm(value); this.clear(); for (const collection of CRM_COLLECTIONS) for (const row of snapshot[collection]) this.put(collection, row); this.world.db.prepare("INSERT OR REPLACE INTO crm_state VALUES('head',?)").run(JSON.stringify({ schemaVersion: 1, revision: snapshot.revision })) }
  importSnapshot(value: unknown): void { this.replaceSnapshot(value) }
  portableSnapshot(): CrmSnapshot | undefined { if (!this.hasData()) return undefined; const snapshot = emptyCrm(); snapshot.revision = this.revision(); for (const collection of CRM_COLLECTIONS) (snapshot[collection] as CrmRow[]) = this.rows(collection); return snapshot }
  exportSnapshot(): CrmSnapshot | undefined { return this.portableSnapshot() }
  clear(): void { this.world.db.exec('DELETE FROM crm_organization_work; DELETE FROM crm_rows; DELETE FROM crm_sources; DELETE FROM crm_command_receipts; DELETE FROM crm_state;'); this.world.db.prepare("INSERT INTO crm_state VALUES('device',?)").run(JSON.stringify({ id: randomUUID() })) }
  /** Safe compatibility migration. Caller performs this in one encompassing transaction. */
  migrateLegacy(): boolean { if (this.hasData()) return false; const value = this.world.db.prepare("SELECT value FROM kv WHERE key='crm.v1'").get() as SqlRow | undefined; if (!value) return false; const snapshot = decodeCrm(JSON.parse(String(value.value))); this.replaceSnapshot(snapshot); check(stable(this.portableSnapshot()) === stable(snapshot), 'CRM migration verification failed.'); this.world.db.prepare("DELETE FROM kv WHERE key='crm.v1'").run(); return true }
  workspaceFingerprint() { return hash({ device: this.world.db.prepare("SELECT body FROM crm_state WHERE key='device'").get(), generation: this.world.getReplacementGeneration() }) }
  rememberBrowserSave(kind: 'person' | 'company', id: string) {
    this.world.db.prepare("INSERT OR REPLACE INTO crm_state VALUES('browser-save',?)").run(JSON.stringify({ kind, id }))
  }
  private lastBrowserSave() {
    const marker = readBody<{ kind: 'person' | 'company'; id: string }>(this.world.db.prepare("SELECT body FROM crm_state WHERE key='browser-save'").get() as SqlRow | undefined)
    if (!marker) return null
    if (marker.kind === 'person') {
      const person = this.get('people', marker.id)
      return person && person.archivedAt === null && !person.mergedIntoId ? { ...marker, name: displayPerson(person) } : null
    }
    const company = this.get('companies', marker.id)
    return company && company.archivedAt === null ? { ...marker, name: company.name } : null
  }
  status() { const counts = Object.fromEntries(CRM_COLLECTIONS.map((collection) => [collection, { active: Number((this.world.db.prepare('SELECT COUNT(*) AS n FROM crm_rows WHERE collection=? AND archived=0').get(collection) as SqlRow).n), total: Number((this.world.db.prepare('SELECT COUNT(*) AS n FROM crm_rows WHERE collection=?').get(collection) as SqlRow).n) }])); return { available: true, schemaVersion: 1, workspaceFingerprint: this.workspaceFingerprint(), lastBrowserSave: this.lastBrowserSave(), revision: this.revision(), counts, cloudEnrichment: false, sendingEnabled: false, pendingCandidates: this.rows('candidates', false).filter((row) => row.status === 'pending').length, pendingProposals: this.rows('proposals', false).filter((row) => row.status === 'pending').length, dueTasks: this.rows('tasks', false).filter((row) => row.completedAt === null && row.dueAt !== null && row.dueAt <= this.now()).length } }
  private lastInteractionDates(collection: 'people' | 'companies'): Map<string, number> {
    const latest = new Map<string, number>(), now = this.now()
    const rows = this.world.db.prepare(`SELECT json_remove(body,'$.raw','$.extra','$.body') AS body
      FROM crm_rows WHERE collection='interactions' AND archived=0 AND json_extract(body,'$.status')='logged'`).iterate()
    for (const entry of rows) {
      const row = readBody<CrmCollectionMap['interactions']>(entry)!
      const at = row.occurredAt ?? row.startAt
      if (at === null || at > now) continue
      const isCalendar = calendarInteraction(row)
      const ids = collection === 'people' ? isCalendar ? confirmedAttendees(row) : row.personIds
        : isCalendar && !row.attendanceConfirmed ? [] : row.companyIds
      for (const id of ids) if (at > (latest.get(id) ?? -Infinity)) latest.set(id, at)
    }
    return latest
  }
  list<K extends CrmCollection>(collection: K, query: CrmListQuery = {}): CrmPage<K> {
    check(isCrmCollection(collection), 'Unknown CRM collection.'); const offset = query.offset ?? 0, limit = query.limit ?? 50
    check(Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(limit) && limit >= 1 && limit <= 500, 'Choose a valid CRM page of at most 500 records.')
    check(query.q === undefined || typeof query.q === 'string' && query.q.length <= 2000, 'Narrow the CRM search to 2,000 characters.'); check(!query.filter || validateCrmFilter(query.filter), 'The saved CRM filter is invalid.')
    const where = ['r.collection=?', query.archived ? 'r.archived=1' : 'r.archived=0'], params: SQLInputValue[] = [collection]
    if (query.q?.trim()) {
      const pattern = '%' + query.q.trim().normalize('NFKC').toLocaleLowerCase('en').replace(/[\\%_]/g, '\\$&') + '%'
      // Visit each person's few company IDs first, then seek by primary key.
      // Without statistics SQLite can otherwise scan every company for each contact.
      where.push("(r.search LIKE ? ESCAPE '\\' OR (r.collection='people' AND EXISTS(SELECT 1 FROM json_each(r.body,'$.companyIds') cid CROSS JOIN crm_rows co ON co.id=cid.value AND co.collection='companies' AND co.archived=0 WHERE co.search LIKE ? ESCAPE '\\')))" ); params.push(pattern, pattern)
    }
    if (query.status) { where.push("json_extract(r.body,'$.status')=?"); params.push(query.status) }
    if (query.groupId) {
      if (['people', 'companies', 'objects'].includes(collection)) { const type = collection === 'people' ? 'person' : collection === 'companies' ? 'company' : 'object'; where.push("EXISTS(SELECT 1 FROM crm_rows m WHERE m.collection='memberships' AND m.archived=0 AND m.group_id=? AND m.entity_id=r.id AND json_extract(m.body,'$.entityType')=?)"); params.push(query.groupId, type) }
      else { where.push('r.group_id=?'); params.push(query.groupId) }
    }
    if (query.entityId) {
      if (collection === 'fields') { where.push("EXISTS(SELECT 1 FROM crm_rows m WHERE m.collection='memberships' AND m.archived=0 AND m.entity_id=? AND m.group_id=r.group_id AND json_extract(m.body,'$.entityType')=json_extract(r.body,'$.entityType'))"); params.push(query.entityId) }
      else if (['notes', 'tasks'].includes(collection)) { where.push("EXISTS(SELECT 1 FROM json_each(r.body,'$.entityRefs') e WHERE json_extract(e.value,'$.id')=?" + (query.entityType ? " AND json_extract(e.value,'$.type')=?" : '') + ')'); params.push(query.entityId); if (query.entityType) params.push(query.entityType) }
      else if (collection === 'interactions') { where.push("(EXISTS(SELECT 1 FROM json_each(r.body,'$.personIds') e WHERE e.value=?) OR EXISTS(SELECT 1 FROM json_each(r.body,'$.companyIds') e WHERE e.value=?))"); params.push(query.entityId, query.entityId) }
      else if (collection === 'relationships') { where.push("(json_extract(r.body,'$.from.id')=? OR json_extract(r.body,'$.to.id')=?)"); params.push(query.entityId, query.entityId) }
      else { where.push('r.entity_id=?'); params.push(query.entityId) }
    }
    const sql = where.join(' AND '), custom = !!query.filter || !!query.sort?.length
    const activity = (collection === 'people' || collection === 'companies') &&
      (query.includeActivity || Array.isArray(query.sort) && query.sort.some(sort => sort?.field === 'lastInteractionAt'))
      ? this.lastInteractionDates(collection) : null
    const result = (rows: CrmCollectionMap[K][], total: number): CrmPage<K> => ({
      revision: this.revision(), collection,
      rows: rows.map(({ raw: _raw, extra: _extra, ...row }) => row) as CrmCollectionMap[K][],
      total, nextOffset: offset + rows.length < total ? offset + rows.length : null,
      ...(activity && query.includeActivity ? { lastInteractionAt: Object.fromEntries(rows.flatMap(row => {
        const date = activity.get(row.id)
        return date === undefined ? [] : [[row.id, date]]
      })) } : {}),
    })
    if (!custom) { const total = Number((this.world.db.prepare(`SELECT COUNT(*) AS n FROM crm_rows r WHERE ${sql}`).get(...params) as SqlRow).n); const rows = (this.world.db.prepare(`SELECT r.body FROM crm_rows r WHERE ${sql} ORDER BY r.ord,r.id LIMIT ? OFFSET ?`).all(...params, limit, offset) as SqlRow[]).map((row) => readBody<CrmCollectionMap[K]>(row)!); return result(rows, total) }
    const fields = this.rows('fieldValues', false), definitions = new Map(this.rows('fields', false).map(field => [field.id, field]))
    const labelValue = (fieldId: string, value: unknown): unknown => { const field = definitions.get(fieldId); const label = (part: unknown) => field?.options.find(option => option.id === part || option.label === part)?.label ?? part; return Array.isArray(value) ? value.map(label) : label(value) }
    const filterLabels = (filter: CrmFilter | null): CrmFilter | null => !filter ? null : 'op' in filter ? { ...filter, rules: filter.rules.map(rule => filterLabels(rule)!) } : filter.field.startsWith('field:') && filter.value !== undefined ? { ...filter, value: labelValue(filter.field.slice(6), filter.value) as typeof filter.value } : filter
    const companyNames = new Map<string, string[]>()
    const resolveField = (record: CrmRow, field: string) => {
      if (field === 'lastInteractionAt') return activity?.get(record.id)
      if (field === 'companyNames') {
        const cached = companyNames.get(record.id)
        if (cached) return cached
        const names = (Array.isArray(record.companyIds) ? record.companyIds : []).flatMap(id => {
          const company = this.get('companies', String(id))
          return company?.archivedAt === null ? [company.name] : []
        })
        companyNames.set(record.id, names)
        return names
      }
      const value = crmFieldValue(record, field, fields)
      return field.startsWith('field:') ? labelValue(field.slice(6), value) : value
    }
    const filter = filterLabels(query.filter ?? null); let records = (this.world.db.prepare(`SELECT r.body FROM crm_rows r WHERE ${sql} ORDER BY r.ord,r.id`).all(...params) as SqlRow[]).map((row) => readBody<CrmCollectionMap[K]>(row)!).filter((row) => matchCrmFilter(row, filter, (field) => resolveField(row, field)))
    if (query.sort?.length) { check(query.sort.length <= 20 && query.sort.every((sort) => sort && typeof sort.field === 'string' && ['asc', 'desc'].includes(sort.direction)), 'The CRM sort is invalid.'); records = records.sort((a, b) => { for (const sort of query.sort!) { const left = resolveField(a, sort.field), right = resolveField(b, sort.field); if (left === right) continue; if (left === undefined || left === null || left === '') return 1; if (right === undefined || right === null || right === '') return -1; const compared = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: 'base' }); if (compared) return sort.direction === 'asc' ? compared : -compared } return a.id.localeCompare(b.id) }) }
    const total = records.length, rows = records.slice(offset, offset + limit); return result(rows, total)
  }
  resolvePerson(id: string): CrmPerson | undefined { const seen = new Set<string>(); let person = this.get('people', id); while (person?.mergedIntoId) { if (seen.has(person.id)) return undefined; seen.add(person.id); person = this.get('people', person.mergedIntoId) } return person }
  private companyConnections(id: string, organizations: CrmOrganizations) {
    const people = this.world.db.prepare(`SELECT json_remove(body,'$.raw','$.extra') AS body FROM crm_rows
      WHERE collection='people' AND archived=0 AND json_extract(body,'$.mergedIntoId') IS NULL ORDER BY ord,id`).all()
      .map(row => readBody<CrmPerson>(row)!)
    const companyRoster = organizations.roster(id, people)
    const employees = new Set(companyRoster.current.map(person => person.id))
    const introductionPaths: CrmIntroductionPath[] = []
    if (employees.size) {
      const active = new Map(people.map(person => [person.id, person]))
      const pairs = new Set<string>()
      const edges = this.world.db.prepare(`SELECT body FROM crm_rows WHERE collection='relationships' AND archived=0
        AND json_extract(body,'$.confirmed')=1 AND json_extract(body,'$.from.type')='person'
        AND json_extract(body,'$.to.type')='person' ORDER BY ord,id`).iterate()
      for (const value of edges) {
        const edge = readBody<CrmCollectionMap['relationships']>(value)!
        const from = active.get(edge.from.id), to = active.get(edge.to.id)
        if (!from || !to || employees.has(from.id) === employees.has(to.id)) continue
        const [via, employee] = employees.has(from.id) ? [to, from] : [from, to]
        const key = JSON.stringify([via.id, employee.id])
        if (pairs.has(key)) continue
        pairs.add(key)
        introductionPaths.push({ id: edge.id, via: { id: via.id, name: displayPerson(via) }, employee: { id: employee.id, name: displayPerson(employee) },
          fromId: from.id, relation: edge.relation, context: edge.context })
        if (introductionPaths.length >= 20) break
      }
    }
    return { companyRoster, introductionPaths }
  }
  private schoolReview(person: CrmPerson) {
    for (const id of [...(person.profileCaptureIds ?? [])].reverse()) {
      const capture = this.get('candidates', id)
      if (capture?.provider === 'profile-capture' && capture.status === 'accepted' && capture.targetId === person.id && !capture.archivedAt) return educationSuggestions(person, capture)
    }
    return educationSuggestions(person)
  }
  private mentionedDocuments(aliases: Set<string>) {
    // The CRM reads reference data independently of the editor's strict document schema.
    const row = this.world.db.prepare("SELECT json_extract(value, '$.revision') AS revision FROM kv WHERE key=? AND json_valid(value)").get(WRITING_KV)
    const revision = typeof row?.revision === 'number' ? row.revision : null
    const generation = this.world.getReplacementGeneration()
    if (!this.writingMentions || this.writingMentions.revision !== revision || this.writingMentions.generation !== generation) {
      const byPerson = new Map<string, MentionedDocument[]>()
      if (revision !== null) {
        const snapshot = this.world.getKv<{ docs?: unknown }>(WRITING_KV)
        if (Array.isArray(snapshot?.docs)) for (const doc of snapshot.docs) {
          if (!object(doc) || doc.archivedAt || typeof doc.id !== 'string' || typeof doc.updatedAt !== 'number') continue
          const summary = { id: doc.id, title: typeof doc.title === 'string' && doc.title ? doc.title : 'Nameless file', updatedAt: doc.updatedAt }
          for (const id of mentionedPeople(doc.content)) {
            const documents = byPerson.get(id)
            if (documents) documents.push(summary)
            else byPerson.set(id, [summary])
          }
        }
      }
      this.writingMentions = { revision, generation, byPerson }
    }
    return unique([...aliases].flatMap(id => this.writingMentions?.byPerson.get(id) ?? []), doc => doc.id)
  }
  detail(collection: CrmCollection, id: string, { writingBacklinks = true } = {}) {
    const stored = this.get(collection, id); check(stored, 'This CRM record is unavailable.', 404)
    const organizations = ['people', 'companies'].includes(collection) ? new CrmOrganizations(this.rows('companies', false)) : undefined
    const person = collection === 'people' ? organizations!.person(stored as CrmPerson) : undefined
    const record = person ?? stored
    const associated = (ids: string[]) => [...new Set(ids)].flatMap(companyId => organizations?.byId.get(companyId) ?? [])
    const entityType: CrmEntityType = collection === 'people' ? 'person' : collection === 'companies' ? 'company' : 'object', aliases = new Set([id])
    if (person && !person.mergedIntoId) {
      const merged = this.world.db.prepare("SELECT id,json_extract(body,'$.mergedIntoId') AS target FROM crm_rows WHERE collection='people' AND archived=1 AND json_type(body,'$.mergedIntoId')='text'").all()
      const children = new Map<string, string[]>()
      for (const row of merged) {
        const target = String(row.target), child = String(row.id), siblings = children.get(target)
        if (siblings) siblings.push(child)
        else children.set(target, [child])
      }
      for (const alias of aliases) for (const child of children.get(alias) ?? []) aliases.add(child)
    }
    const pagination: Record<string, { total: number; returned: number; hasMore: boolean; limit: number; nextOffset: number | null }> = {}
    const related = <K extends CrmCollection>(part: K): CrmCollectionMap[K][] => {
      const pages = [...aliases].map(entityId => this.list(part, { entityId, entityType, limit: 200 }))
      const rows = unique(pages.flatMap(page => page.rows))
      const total = pages.reduce((count, page) => count + page.total, 0), returned = rows.length
      pagination[part] = { total, returned, hasMore: total > returned, limit: 200, nextOffset: total > returned ? returned : null }
      return rows
    }
    const memberships = related('memberships'), groupIds = new Set(memberships.map(row => row.groupId))
    const history = this.world.db.prepare(`SELECT body FROM crm_rows WHERE collection='history'
      AND json_extract(body,'$.collection')=? AND json_extract(body,'$.recordId') IN (SELECT value FROM json_each(?))
      ORDER BY ord DESC,id DESC LIMIT 100`).all(collection, JSON.stringify([...aliases])).map(row => readBody<CrmCollectionMap['history']>(row)!)
    const documents = writingBacklinks && person ? this.mentionedDocuments(aliases) : []
    const relatedRecords = { educationSuggestions: person ? this.schoolReview(person) : [], documents, memberships, groups: this.rows('groups').filter((row) => groupIds.has(row.id)), fields: this.rows('fields').filter((row) => groupIds.has(row.groupId)), fieldValues: related('fieldValues'), notes: related('notes'), interactions: related('interactions'), tasks: related('tasks'), relationships: related('relationships'), history, companies: associated(person?.companyIds ?? []), affiliationOrganizations: associated(person?.affiliations?.flatMap(role => role.organizationId ?? []) ?? []), ...(collection === 'companies' ? this.companyConnections(id, organizations!) : {}) }
    const relatedPagination = pagination
    return { revision: this.revision(), collection, record, related: relatedRecords, relatedPagination, ...relatedRecords, ...(collection === 'people' ? { canonicalId: this.resolvePerson(id)?.id ?? id } : {}) }
  }
  // Keep only names and destinations hot between keystrokes, never full CRM records.
  private mentionIndex?: { key: string; rows: { label: string; kind: string; href: string; name: string }[] }
  readerMentions(query: string) {
    const key = this.workspaceFingerprint() + ':' + this.revision()
    const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim()
    if (this.mentionIndex?.key !== key) {
      const names = this.world.db.prepare(`SELECT collection,id,
        CASE WHEN collection='people' THEN coalesce(nullif(trim(json_extract(body,'$.fullName')),''),
          trim(coalesce(json_extract(body,'$.firstName'),'') || ' ' || coalesce(json_extract(body,'$.lastName'),'')))
          ELSE json_extract(body,'$.name') END AS label
        FROM crm_rows WHERE collection IN ('people','companies') AND archived=0
        AND json_extract(body,'$.mergedIntoId') IS NULL ORDER BY ord,id`).all()
      const rows = names.flatMap(row => {
        const label = String(row.label || '').trim()
        if (!label) return []
        const person = row.collection === 'people'
        const href = '#/people?' + (person ? 'person=' : 'tab=companies&company=') + encodeURIComponent(String(row.id))
        return [{ label, kind: person ? 'Person' : 'Company', href, name: fold(label) }]
      })
      this.mentionIndex = { key, rows }
    }
    const q = fold(query)
    if (!q) return []
    const { rows } = this.mentionIndex
    const buckets: (typeof rows)[] = [[], [], []]
    for (const row of rows) {
      const offset = row.name.indexOf(q)
      if (offset < 0) continue
      const bucket = buckets[row.name === q ? 0 : offset === 0 ? 1 : 2]
      if (bucket.length < 12) bucket.push(row)
    }
    return buckets.flat().slice(0, 12).map(({ label, kind, href }) => ({ label, kind, href }))
  }
  mentionPeople(profileFields = false) {
    const companies = new Map((this.world.db.prepare("SELECT id,json_extract(body,'$.name') AS name FROM crm_rows WHERE collection='companies' AND archived=0").all() as SqlRow[]).map(row => [String(row.id), String(row.name)]))
    // Extract the search fields in SQLite; imported originals and source payloads never enter this response.
    const extra = profileFields ? "'tags',json_extract(body,'$.tags'),'revision',json_extract(body,'$.revision')," : ''
    const people = this.world.db.prepare(`SELECT json_object(${extra}'id',id,'fullName',json_extract(body,'$.fullName'),'firstName',json_extract(body,'$.firstName'),'lastName',json_extract(body,'$.lastName'),'emails',json_extract(body,'$.emails'),'jobTitle',json_extract(body,'$.jobTitle'),'avatarAssetId',json_extract(body,'$.avatarAssetId'),'companyIds',json_extract(body,'$.companyIds'),'organizationNames',json((SELECT json_group_array(json_extract(role.value,'$.organization')) FROM json_each(body,'$.affiliations') role))) AS body FROM crm_rows WHERE collection='people' AND archived=0 AND json_extract(body,'$.mergedIntoId') IS NULL`).all() as SqlRow[]
    return { revision: this.revision(), companies: [...companies].map(([id,name]) => ({id,name})), rows: people.map(row => {
      const person = readBody<CrmPerson & { organizationNames: string[] }>(row)!
      return { ...(profileFields && {tags:person.tags, revision:person.revision}), id: person.id, fullName: person.fullName, firstName: person.firstName, lastName: person.lastName, emails: person.emails, jobTitle: person.jobTitle, avatarAssetId: person.avatarAssetId, companyNames: unique([...(person.companyIds ?? []).flatMap(id => companies.get(id) ?? []), ...(person.organizationNames ?? []).filter(Boolean)]) }
    }) }
  }
  duplicates() {
    const people = this.rows('people', false)
    const byId = new Map(people.map(person => [person.id, person]))
    return duplicatePeople(people).filter(pair => {
      const separate = byId.get(pair.firstId)?.separateProfileIds
      return !Array.isArray(separate) || !separate.includes(pair.secondId)
    })
  }
  /** Imported schemas may underdeclare a type that retained memberships/fields actually use. */
  groupSupports(group: CrmCollectionMap['groups'], type: CrmEntityType): boolean {
    if (compatibleGroup(group, type)) return true
    return !!this.world.db.prepare("SELECT 1 FROM crm_rows WHERE collection IN ('memberships','fields') AND group_id=? AND json_extract(body,'$.entityType')=? LIMIT 1").get(group.id, type)
  }
  private active(ref: CrmEntityRef) { const row = this.get(entityCollection(ref.type), ref.id); check(row && row.archivedAt === null && !(ref.type === 'person' && (row as CrmPerson).mergedIntoId), 'A referenced contact, company or object is unavailable.'); return row! }
  private references(collection: CrmCollection, record: CrmRow, previous?: CrmRow): void {
    // Existing links survive Trash, so deleting a company never locks its contacts or activity.
    // New links must still point to active records.
    const retained = new Set<string>(), refKey = (ref: CrmEntityRef) => ref.type + ':' + ref.id
    if (previous) {
      for (const [field, type] of [['companyIds', 'company'], ['personIds', 'person'], ['mentionIds', 'person']] as const)
        if (Array.isArray(previous[field])) for (const id of previous[field]) if (typeof id === 'string') retained.add(type + ':' + id)
      if (Array.isArray(previous.affiliations)) for (const role of previous.affiliations) if (object(role) && typeof role.organizationId === 'string') retained.add('company:' + role.organizationId)
      if (Array.isArray(previous.entityRefs)) for (const ref of previous.entityRefs) if (validEntityRef(ref)) retained.add(refKey(ref))
      for (const ref of [previous.from, previous.to]) if (validEntityRef(ref)) retained.add(refKey(ref))
    }
    const active = (ref: CrmEntityRef) => {
      const target = this.get(entityCollection(ref.type), ref.id)
      if (target && target.archivedAt !== null && !target.mergedIntoId && retained.has(refKey(ref))) return target
      return this.active(ref)
    }
    if (collection === 'people') { for (const id of (record as CrmPerson).companyIds) active({ type: 'company', id }); for (const affiliation of (record as CrmPerson).affiliations ?? []) if (affiliation.organizationId) active({ type: 'company', id: affiliation.organizationId }) }
    if (collection === 'groups') { const group = record as CrmCollectionMap['groups'], seen = new Set([group.id]); let parent = group.parentId; while (parent) { check(!seen.has(parent), 'Group hierarchy cannot contain a cycle.'); seen.add(parent); const row = this.get('groups', parent); check(row && !row.archivedAt, 'Choose an available parent group.'); parent = row!.parentId } }
    if (collection === 'memberships' || collection === 'fieldValues') { const row = record as CrmCollectionMap['memberships']; active({ type: row.entityType, id: row.entityId }); const group = this.get('groups', row.groupId); check(group && !group.archivedAt && this.groupSupports(group, row.entityType), 'Choose a compatible available CRM group.'); if (collection === 'fieldValues') { const value = record as CrmFieldValue, field = this.get('fields', value.fieldId); check(field && !field.archivedAt && field.groupId === value.groupId && field.entityType === value.entityType, 'The custom field is unavailable for this group.'); value.value = this.fieldValue(field!, value.value) as typeof value.value } }
    if (collection === 'fields') { const field = record as CrmField, group = this.get('groups', field.groupId); check(group && !group.archivedAt && this.groupSupports(group, field.entityType), 'Choose a compatible group for this custom field.'); for (const value of this.rows('fieldValues', false).filter((value) => value.fieldId === field.id)) { const previous = this.get('fields', field.id); if (previous) { try { this.fieldValue(previous, value.value) } catch { continue } } this.fieldValue(field, value.value) } }
    if (collection === 'notes' || collection === 'tasks') { const row = record as CrmCollectionMap['notes'] | CrmCollectionMap['tasks']; for (const ref of row.entityRefs) active(ref); if (collection === 'notes') { const note = record as CrmCollectionMap['notes']; if (note.parentId) check(!!this.get('notes', note.parentId), 'The parent comment is unavailable.'); for (const id of note.mentionIds) { const member = this.get('members', id); if (!member || member.archivedAt !== null) active({ type: 'person', id }) } } }
    if (collection === 'interactions' || collection === 'objects' || collection === 'campaigns' || collection === 'sequences') { const row = record as CrmInteraction; for (const id of row.personIds ?? []) active({ type: 'person', id }); for (const id of row.companyIds ?? []) active({ type: 'company', id }) }
    if (collection === 'relationships') { const relationship = record as CrmCollectionMap['relationships']; active(relationship.from); active(relationship.to) }
    if (collection === 'views') { const view = record as CrmCollectionMap['views']; if (view.groupId) check(!!this.get('groups', view.groupId), 'The view group is unavailable.'); if (view.groupBy?.startsWith('field:')) check(!!this.get('fields', view.groupBy.slice(6)), 'The board field is unavailable.') }
    for (const key of ['avatarAssetId', 'logoAssetId']) if (typeof record[key] === 'string') check(!!this.world.getAssetMeta(String(record[key])), 'Retain the original image before linking it.')
    for (const key of ['attachmentAssetIds', 'originalAssetIds']) if (Array.isArray(record[key])) for (const id of record[key]) check(typeof id === 'string' && !!this.world.getAssetMeta(id), 'Retain original files before linking them.')
  }
  private fieldValue(field: CrmField, value: unknown): unknown {
    if (value === null) return null
    const kind = field.type.toLowerCase().replace(/[-_ ]/g, '')
    if (['select', 'singleselect', 'multiselect', 'selectmultiple'].includes(kind)) {
      const multiple = ['multiselect', 'selectmultiple'].includes(kind), values = multiple ? value : [value]
      check(Array.isArray(values), 'Choose available options from this group’s field.')
      const normalized = (values as unknown[]).map(part => { check(typeof part === 'string', 'Choose an available option from this group’s field.'); const byId = field.options.find(option => option.id === part); if (byId) return byId.id; const byLabel = field.options.filter(option => option.label === part); check(byLabel.length === 1, 'Choose an available option from this group’s field; ambiguous labels need their option identity.'); return byLabel[0].id })
      return multiple ? unique(normalized) : normalized[0]
    }
    if (kind === 'number') check(typeof value === 'number' && Number.isFinite(value), 'This custom field needs a finite number.')
    else if (['checkbox', 'boolean'].includes(kind)) check(typeof value === 'boolean', 'This custom field needs true or false.')
    return value
  }
  command(input: CrmCommand, actor = 'local'): CrmCommandResult {
    const result = this.world.tx(() => this.commandInTransaction(input, actor))
    if (!result.replayed) this.options.bus?.publish({ v: 1, from: 'crm-service', change: { type: 'kv', keys: ['crm.v1'] } })
    return result
  }

  /** The enclosing capture transaction publishes changes only after commit. */
  commandInTransaction(input: CrmCommand, actor: string): CrmCommandResult {
    if (!this.world.db.isTransaction) throw new Error('A CRM transaction is required.')
    check(typeof input.requestId === 'string' && input.requestId.length > 0 && input.requestId.length <= 200 && typeof input.operation === 'string', 'Provide a unique bounded CRM request identity.')
    const fingerprint = hash(input), generation = this.world.getReplacementGeneration()
      check(!this.world.getKv('importInProgress') && this.world.getSettings()?.firstRunComplete && generation === this.world.getReplacementGeneration(), 'Finish workspace setup or restore recovery before editing contacts.', 409)
      const receipt = this.world.db.prepare('SELECT fingerprint,body FROM crm_command_receipts WHERE id=?').get(input.requestId) as SqlRow | undefined
      if (receipt) { check(receipt.fingerprint === fingerprint, 'This CRM request identity was already used for different data.', 409); return { ...(JSON.parse(String(receipt.body)) as CrmCommandResult), replayed: true } }
      const changes: Change[] = [], now = this.now(), put = <K extends CrmCollection>(collection: K, data: Record<string, unknown>, previous?: CrmCollectionMap[K], validate = true): CrmCollectionMap[K] => {
        // Undo supplies the complete retained row, including the absence of optional fields.
        const fields = previous && input.operation !== 'undo_merge' ? { ...previous, ...data } : data
        const row = previous ? validateCrmRow(collection, { ...fields, id: previous.id, createdAt: previous.createdAt, revision: previous.revision + 1, updatedAt: Math.max(now, previous.updatedAt + 1) }) : createCrmRecord(collection, data, now, randomUUID)
        if (validate) this.references(collection, row, previous)
        const saved = this.put(collection, row); changes.push({ collection, id: saved.id, before: previous ?? null, after: saved }); return saved
      }
      const linkCapturedOrganizations = (overrides: Record<string, unknown>) => {
        const organizations = new CrmOrganizations(this.rows('companies', false))
        const roles = organizations.consolidateHeaders(overrides.affiliations as NonNullable<CrmPerson['affiliations']>)
        overrides.affiliations = roles.map(role => {
          let company = organizations.match(role)
          const evidence = role.evidence.findLast(entry => entry.sourceRef?.provider === 'profile-capture')
          const source = evidence?.sourceRef ? { ...evidence.sourceRef, provider: 'profile-affiliation', externalId: hash([evidence.sourceRef.externalId, role.id]) } : null
          if (!company && !role.organizationId && !organizations.candidates(role).length && source) {
            const key = organizationUrlKey(role.organizationUrl ?? '')
            company = put('companies', { name: role.organization, organizationType: role.kind === 'education' || key.startsWith('linkedin.com/school/') ? 'school' : 'company',
              urls: role.organizationUrl ? [role.organizationUrl] : [], domain: key && !/[/?]/.test(key) ? key : '',
              ...(role.organizationLogoUrl ? { logoUrl: role.organizationLogoUrl } : {}),
              sourceRefs: [source] })
            organizations.add(company)
          } else if (company && source) {
            const additionalUrl = role.organizationUrl && !company.urls.some(url => organizationUrlKey(url) === organizationUrlKey(role.organizationUrl!))
            const school = !company.organizationType && [role.organizationUrl || '', ...company.urls].some(url => organizationUrlKey(url).startsWith('linkedin.com/school/'))
            const additionalLogo = !company.logoAssetId && !company.logoUrl && role.organizationLogoUrl
            if (additionalUrl || additionalLogo || school) {
              company = put('companies', { sourceRefs: unique([...company.sourceRefs, source], sourceKey), ...(school ? { organizationType: 'school' } : {}), ...(additionalUrl ? { urls: [...company.urls, role.organizationUrl] } : {}), ...(additionalLogo ? { logoUrl: role.organizationLogoUrl } : {}) }, company)
              organizations.add(company)
            }
          }
          return company ? { ...role, organizationId: company.id } : role
        })
        overrides.companyIds = organizations.person({ affiliations: overrides.affiliations, companyIds: overrides.companyIds ?? [] } as CrmPerson).companyIds
      }
      const required = <K extends CrmCollection>(collection: K, id: unknown, expected: unknown = input.expectedRecordRevision): CrmCollectionMap[K] => { check(typeof id === 'string', 'Choose a CRM record.'); const record = this.get(collection, String(id)); check(record, 'This CRM record is unavailable.', 404); check(Number.isSafeInteger(expected) && record!.revision === expected, 'This CRM record changed. Refresh its latest saved version before applying your edit.', 409); return record! }
      const collection = input.collection; let output: Omit<CrmCommandResult, 'ok' | 'revision' | 'operation'> = {}
      if (input.operation === 'create') { check(isCrmCollection(collection) && !['history'].includes(String(collection)) && object(input.record), 'Choose a supported CRM collection and record.'); check(!input.record!.id || !this.get(collection!, String(input.record!.id)), 'That CRM identity already exists.', 409); output.record = put(collection!, input.record!) }
      else if (input.operation === 'review_education') {
        const person = required('people', input.id)
        check(!person.archivedAt && !person.mergedIntoId, 'Open the active contact to review its education.', 409)
        const clue = this.schoolReview(person).find(item => item.id === input.suggestionId)
        if (!clue) throw new CrmError('The school suggestion changed. Refresh and review its current source.', 409)
        check(input.decision === 'confirm' || input.decision === 'dismiss', 'Choose whether to add or dismiss this school.')
        if (input.decision === 'dismiss') {
          output.record = put('people', { dismissedEducationSuggestions: [...(person.dismissedEducationSuggestions ?? []), schoolDismissalKey(clue.organization)] }, person)
        } else {
          const evidence = { label: 'Confirmed by you from ' + clue.sourceLabel.toLowerCase(), excerpt: clue.excerpt, ...(clue.url ? { url: clue.url } : {}), ...(clue.sourceRef ? { sourceRef: clue.sourceRef } : {}) }
          const affiliation = { id: randomUUID(), kind: 'education' as const, organization: clue.organization, evidence: [evidence] }
          const organization = new CrmOrganizations(this.rows('companies', false)).match(affiliation)
          output.record = put('people', { affiliations: [...(person.affiliations ?? []), organization ? { ...affiliation, organizationId: organization.id } : affiliation] }, person)
        }
      }
      else if (input.operation === 'update') { check(isCrmCollection(collection) && collection !== 'history' && object(input.patch), 'Choose a record and a patch.'); check(!Object.keys(input.patch!).some((key) => ['id', 'createdAt', 'updatedAt', 'revision', 'archivedAt', 'mergedIntoId'].includes(key)), 'Use the dedicated archive or merge action for protected CRM fields.'); const before = required(collection!, input.id); check(!before.archivedAt, 'Restore the CRM record before editing it.'); const patch = { ...input.patch }
        if (actor === 'reader-enrichment' && collection === 'people' && Array.isArray(patch.affiliations)) linkCapturedOrganizations(patch)
        output.record = put(collection!, patch, before)
      }
      else if (input.operation === 'archive' || input.operation === 'restore') { check(isCrmCollection(collection) && collection !== 'history', 'Choose a CRM record to move.'); const before = required(collection!, input.id); check(!(['people', 'companies'].includes(collection!) && input.operation === 'restore' && before.mergedIntoId), 'Undo the merge to restore this merged record.'); output.record = put(collection!, { archivedAt: input.operation === 'archive' ? now : null, ...(collection === 'memberships' && before.affiliationRule ? input.operation === 'archive' ? { ruleExcluded: true } : { ruleExcluded: false, affiliationRule: null } : {}) }, before, input.operation === 'restore') }
      else if (input.operation === 'comment') { check(object(input.record), 'Write a comment.'); check(typeof input.record!.body === 'string' && !!input.record!.body.trim(), 'Write a comment before saving.'); output.record = put('notes', input.record!) }
      else if (input.operation === 'complete_task') {
        const before = required('tasks', input.id); check(!before.archivedAt, 'Restore this task before completing it.')
        output.record = put('tasks', { completedAt: input.completed === false ? null : now }, before)
        if (input.completed !== false && before.completedAt === null) {
          const recurrence = object(before.recurrence) ? before.recurrence : typeof before.recurrenceFrequency === 'string' ? { frequency: before.recurrenceFrequency, interval: 1 } : object(before.raw) && typeof before.raw.recurrenceFrequency === 'string' ? { frequency: before.raw.recurrenceFrequency, interval: 1 } : null
          if (recurrence) {
            const frequency = String(recurrence.frequency).toLowerCase(), interval = recurrence.interval ?? 1
            if (!['daily', 'weekday', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'].includes(frequency) || !Number.isSafeInteger(interval) || Number(interval) < 1 || Number(interval) > 365) output.recurrenceUnsupported = 'This source recurrence is preserved. Choose a supported daily, weekday, weekly, biweekly, monthly, quarterly or yearly recurrence before generating the next task.'
            else {
              const due = new Date(before.dueAt ?? now), anchorDay = typeof recurrence.anchorDay === 'number' ? recurrence.anchorDay : due.getUTCDate()
              if (frequency === 'weekday') { for (let n = 0; n < Number(interval); n++) { do { due.setUTCDate(due.getUTCDate() + 1) } while ([0, 6].includes(due.getUTCDay())) } }
              else if (['daily', 'weekly', 'biweekly'].includes(frequency)) due.setUTCDate(due.getUTCDate() + Number(interval) * (frequency === 'biweekly' ? 14 : frequency === 'weekly' ? 7 : 1))
              else { const month = due.getUTCMonth() + (frequency === 'yearly' ? 12 : frequency === 'quarterly' ? 3 : 1) * Number(interval); due.setUTCDate(1); due.setUTCMonth(month); const lastDay = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 0)).getUTCDate(); due.setUTCDate(Math.min(anchorDay, lastDay)) }
              output.nextTask = put('tasks', { ...before, id: randomUUID(), createdAt: now, updatedAt: now, dueAt: due.getTime(), completedAt: null, sourceRefs: [], recurrence: { ...recurrence, frequency, interval, anchorDay }, recurrenceParentId: before.id })
            }
          }
        }
      }
      else if (input.operation === 'memberships_add') {
        check(validEntityRef(input.entity) && Array.isArray(input.groupIds) && input.groupIds.length > 0 && input.groupIds.length <= 100 && input.groupIds.every(id => typeof id === 'string' && id), 'Choose a contact and between 1 and 100 groups.')
        const entity = input.entity as CrmEntityRef, ids = [...new Set(input.groupIds as string[])]
        this.active(entity)
        for (const id of ids) { const group = this.get('groups', id); check(group && !group.archivedAt && this.groupSupports(group, entity.type), 'Choose compatible available CRM groups.') }
        output.records = ids.map(groupId => {
          const existing = this.rows('memberships', false).find(row => row.groupId === groupId && row.entityId === entity.id && row.entityType === entity.type)
          return existing ? existing.affiliationRule ? put('memberships', { affiliationRule: null }, existing) : existing : put('memberships', { groupId, entityType: entity.type, entityId: entity.id })
        })
      }
      else if (input.operation === 'membership') {
        check(typeof input.groupId === 'string' && validEntityRef(input.entity), 'Choose a contact and group.')
        const entity = input.entity as CrmEntityRef, existing = this.rows('memberships', false).find(row => row.groupId === input.groupId && row.entityId === entity.id && row.entityType === entity.type)
        if (input.remove === true) {
          check(existing, 'This record is not in that group.')
          const before = required('memberships', existing!.id)
          output.record = put('memberships', { archivedAt: now, ...(before.affiliationRule ? { ruleExcluded: true } : {}) }, before)
        } else if (existing) output.record = existing.affiliationRule ? put('memberships', { affiliationRule: null }, existing) : existing
        else output.record = put('memberships', { groupId: input.groupId, entityType: entity.type, entityId: entity.id })
      }
      else if (input.operation === 'set_field' || input.operation === 'pipeline_move') { check(typeof input.fieldId === 'string' && validEntityRef(input.entity) && input.value !== undefined, 'Choose a custom field, record and value.'); const field = this.get('fields', String(input.fieldId)); check(field && !field.archivedAt, 'This custom field is unavailable.'); const entity = input.entity as CrmEntityRef, existing = this.rows('fieldValues', false).find((row) => row.fieldId === field!.id && row.entityId === entity.id && row.entityType === entity.type); const before = existing ? required('fieldValues', existing.id) : undefined; if (!existing) check(input.expectedRecordRevision === undefined || input.expectedRecordRevision === 0, 'The custom field value changed.', 409); output.record = put('fieldValues', { fieldId: field!.id, groupId: field!.groupId, entityType: entity.type, entityId: entity.id, value: input.value }, before) }
      else if (input.operation === 'log_reader_interaction') {
        check(actor === 'reader-organization' && object(input.record), 'Open a saved record in Reader to log an interaction.', 403)
        const startAt = typeof input.record!.startAt === 'number' ? input.record!.startAt : now
        const occurredAt = startAt <= now ? startAt : null
        output.record = put('interactions', { ...input.record!, startAt, occurredAt, status: occurredAt === null ? 'scheduled' : 'logged' })
      }
      else if (input.operation === 'log_calendar') { check(object(input.record), 'Select a calendar event.'); const record = input.record!, refs = Array.isArray(record.sourceRefs) ? record.sourceRefs as CrmSourceRef[] : []; check(refs.some((ref) => /calendar|ics|luma|partiful/.test(ref.provider)), 'A calendar interaction needs retained event provenance.'); const existing = unique(refs.flatMap((ref) => this.findBySource('interactions', ref))); check(existing.length <= 1, 'This event has multiple local matches. Review it before logging.', 409); if (existing.length) { if (input.confirmAttendance === true) { const before = required('interactions', existing[0].id); check(before.status !== 'cancelled' && before.startAt !== null && before.startAt <= now, 'Only a past, uncancelled event can be confirmed attended.'); output.record = put('interactions', { status: 'logged', attendanceConfirmed: true, confirmedPersonIds: before.personIds, occurredAt: before.startAt }, before) } else {
          const saved = existing[0]
          check(saved.archivedAt === null, 'Restore the saved calendar interaction before adding it to another contact.', 409)
          const personIds = firstUnique([...saved.personIds, ...(Array.isArray(record.personIds) ? record.personIds : [])], stable)
          const companyIds = firstUnique([...saved.companyIds, ...(Array.isArray(record.companyIds) ? record.companyIds : [])], stable)
          output.record = personIds.length === saved.personIds.length && companyIds.length === saved.companyIds.length ? saved : put('interactions', { personIds, companyIds, ...(saved.attendanceConfirmed ? { confirmedPersonIds: saved.confirmedPersonIds ?? saved.personIds } : {}) }, saved)
        } } else output.record = put('interactions', { ...record, status: record.status === 'cancelled' ? 'cancelled' : input.confirmAttendance === true && typeof record.startAt === 'number' && record.startAt <= now ? 'logged' : 'scheduled', attendanceConfirmed: input.confirmAttendance === true && typeof record.startAt === 'number' && record.startAt <= now && record.status !== 'cancelled', occurredAt: input.confirmAttendance === true && typeof record.startAt === 'number' && record.startAt <= now && record.status !== 'cancelled' ? record.startAt : null }) }
      else if (input.operation === 'link_profile_organizations') {
        check(actor === 'profile-capture', 'Use profile enrichment to reconcile saved affiliations.', 403)
        const person = required('people', input.id)
        check(person.archivedAt === null && !person.mergedIntoId, 'Choose an active contact.', 409)
        const patch = { affiliations: person.affiliations ?? [], companyIds: person.companyIds }
        const before = stable(patch)
        linkCapturedOrganizations(patch)
        output.record = stable(patch) !== before ? put('people', patch, person) : person
      }
      else if (input.operation === 'review_candidate') {
        const candidate = required('candidates', input.id); check(candidate.status === 'pending', 'This discovery has already been reviewed.', 409)
        if (candidate.provider === 'profile-capture') check(actor === 'profile-capture', 'Use the profile capture review to choose the fields before saving.', 403)
        if (input.accept !== false) {
          const targetCollection: CrmCollection = candidate.kind === 'person' ? 'people' : candidate.kind === 'company' ? 'companies' : candidate.kind === 'interaction' ? 'interactions' : candidate.kind === 'relationship' ? 'relationships' : candidate.kind === 'update' && isCrmCollection(candidate.payload.collection) ? candidate.payload.collection : 'people'
          check(candidate.kind !== 'merge' && !['history', 'candidates', 'proposals', 'imports', 'members'].includes(targetCollection), 'Review this change through its dedicated comparison.')
          const protectedKeys = new Set(['id', 'revision', 'createdAt', 'updatedAt', 'archivedAt', 'mergedIntoId'])
          const original = candidate.kind === 'update' && object(candidate.payload.patch) ? candidate.payload.patch : candidate.payload
          const patch = Object.fromEntries(Object.entries(original).filter(([key]) => !protectedKeys.has(key)))
          if (candidate.kind === 'person' && candidate.provider === 'google-contacts' && object(candidate.raw) && candidate.sourceRefs[0]) {
            Object.assign(patch, googleContactDetails(candidate.raw, candidate.sourceRefs[0]))
          }
          const overrides = object(input.patch) ? { ...input.patch } : {}
          if (actor === 'profile-capture' && targetCollection === 'people' && Array.isArray(overrides.affiliations)) linkCapturedOrganizations(overrides)
          check(!Object.keys(overrides).some((key) => protectedKeys.has(key)), 'Use the dedicated archive or merge action for protected CRM fields.')
          const previousAcceptance = candidate.kind === 'person' ? this.rows('candidates').findLast(row => row.id !== candidate.id && row.status === 'accepted' && row.provider === candidate.provider && row.accountId === candidate.accountId && row.externalId === candidate.externalId) : undefined
          const continuityTarget = previousAcceptance?.targetId ? this.resolvePerson(previousAcceptance.targetId) : undefined
          if (input.createSeparate === true) check(candidate.kind === 'person' && !previousAcceptance, 'Only an initial person suggestion can create a separate contact. This source identity was already reviewed; update its existing contact instead.', 409)
          if (previousAcceptance) check(continuityTarget && continuityTarget.archivedAt === null && (typeof input.targetId !== 'string' || input.targetId === continuityTarget.id), 'This source identity already belongs to another or archived contact. Restore or review its existing contact instead of creating or relinking it.', 409)
          const targetId = input.createSeparate === true ? null : continuityTarget?.id ?? (typeof input.targetId === 'string' ? input.targetId : candidate.targetId)
          if (targetId) {
            const target = required(targetCollection, targetId, input.expectedTargetRevision), additive: Record<string, unknown> = {}; check(target.archivedAt === null && !(targetCollection === 'people' && (target as CrmPerson).mergedIntoId), 'The selected record is archived or merged. Refresh and choose an active canonical record.', 409)
            for (const [key, value] of Object.entries(patch)) {
              if (['emails', 'phones', 'urls', 'companyIds', 'tags'].includes(key) && Array.isArray(value)) additive[key] = firstUnique([...(Array.isArray(target[key]) ? target[key] : []), ...value], item => typeof item === 'string' && key === 'emails' ? normalizeEmail(item) : typeof item === 'string' && key === 'urls' ? normalizeProfileUrl(item) || item : stable(item))
              else if (key === 'affiliations' && candidate.provider === 'google-contacts' && Array.isArray(value)) {
                const roles = Array.isArray(target.affiliations) ? target.affiliations : []
                additive.affiliations = unique([...roles, ...value], role => role.id)
              }
              else if (key === 'raw') additive.raw = value
              else if (target[key] === undefined || target[key] === null || target[key] === '' || Array.isArray(target[key]) && !target[key].length) additive[key] = value
            }
            output.record = put(targetCollection, { ...additive, ...overrides, sourceRefs: unique([...target.sourceRefs, ...candidate.sourceRefs], sourceKey) }, target)
          } else {
            const sourceRefs = unique([...candidate.sourceRefs, ...(Array.isArray(patch.sourceRefs) ? patch.sourceRefs as CrmSourceRef[] : [])], sourceKey)
            const observedFolkActivity = candidate.provider === 'folk' && patch.status === 'logged' && !['calendar', 'event'].includes(String(patch.type)) && typeof patch.occurredAt === 'number' && patch.occurredAt <= now
            output.record = put(targetCollection, { ...patch, ...overrides, ...(targetCollection === 'interactions' && !observedFolkActivity ? { status: patch.status === 'cancelled' ? 'cancelled' : input.confirmAttendance === true && typeof patch.startAt === 'number' && patch.startAt <= now ? 'logged' : 'scheduled', attendanceConfirmed: input.confirmAttendance === true && typeof patch.startAt === 'number' && patch.startAt <= now && patch.status !== 'cancelled', occurredAt: input.confirmAttendance === true && typeof patch.startAt === 'number' && patch.startAt <= now && patch.status !== 'cancelled' ? patch.startAt : null } : {}), sourceRefs, ...(candidate.raw === undefined ? {} : { raw: candidate.raw }) })
          }
        }
        if (actor === 'profile-capture' && input.accept !== false && input.groupId !== undefined) {
          check(typeof input.groupId === 'string' && !!input.groupId, 'Choose an available group.')
          const entityId = (output.record as CrmRow).id, entityType = candidate.kind
          const existing = this.rows('memberships', false).find(row => row.groupId === input.groupId && row.entityId === entityId && row.entityType === entityType)
          if (!existing) put('memberships', { groupId: input.groupId, entityId, entityType })
          else if (existing.affiliationRule) put('memberships', { affiliationRule: null }, existing)
        }
        output.candidate = put('candidates', { status: input.accept === false ? 'dismissed' : 'accepted', ...(input.accept !== false && output.record ? { targetId: (output.record as CrmRow).id } : {}) }, candidate)
      }
      else if (input.operation === 'review_proposal') { const proposal = required('proposals', input.id); check(proposal.status === 'pending', 'This enrichment proposal has already been reviewed.', 409); if (input.approve !== false) { if (proposal.clientId !== 'local') { check(this.proposalAuthorizer, 'This assistant connection must be reauthorized before its proposal can apply.', 403); this.proposalAuthorizer!(proposal) } check(!['history', 'proposals', 'imports', 'members'].includes(proposal.collection), 'This proposal targets a protected CRM collection.'); check(!Object.keys(proposal.patch).some((key) => ['revision', 'createdAt', 'updatedAt', 'archivedAt', 'mergedIntoId'].includes(key)), 'This proposal changes protected CRM metadata.'); if (proposal.targetId) { const target = required(proposal.collection, proposal.targetId, proposal.expectedRecordRevision); output.record = put(proposal.collection, proposal.patch, target) } else output.record = put(proposal.collection, proposal.patch) } output.proposal = put('proposals', { status: input.approve === false ? 'rejected' : 'approved', decidedAt: now, ...(input.approve !== false && output.record && !proposal.targetId ? { targetId: (output.record as CrmRow).id } : {}) }, proposal) }
      else if (input.operation === 'import') { const imported = input.collections ?? input.records ?? input.snapshot; check(object(imported), 'Choose a retained CRM import.'); check(input.status === undefined || ['complete', 'partial', 'failed'].includes(String(input.status)), 'Choose a valid import receipt state.'); check(input.sourceErrors === undefined || Array.isArray(input.sourceErrors) && input.sourceErrors.length <= 1000 && input.sourceErrors.every(error => typeof error === 'string' && error.length <= 10000), 'Import limitations must be a bounded text list.'); check(input.completeness === undefined || object(input.completeness) && Object.values(input.completeness).every(value => typeof value === 'boolean'), 'Import completeness must name boolean capabilities.'); const counts = { created: 0, unchanged: 0, staged: 0 }; for (const part of CRM_COLLECTIONS) { if (['history', 'imports'].includes(part)) continue; const rows = (imported as Record<string, unknown>)[part]; if (rows === undefined) continue; check(Array.isArray(rows) && rows.length <= 10000, 'Import at most 10,000 rows per collection in a batch.'); for (const raw of rows as unknown[]) { check(object(raw), 'An imported CRM record is invalid.'); const proposed = createCrmRecord(part, raw as Record<string, unknown>, now, randomUUID), contentVersion = 'content:' + hash(importedContent(proposed)); proposed.sourceRefs = proposed.sourceRefs.map(ref => ({ ...ref, version: ref.version ?? contentVersion })); const direct = this.get(part, proposed.id), sourceMatches = part === 'candidates' ? [] : unique(proposed.sourceRefs.flatMap((ref) => this.findBySource(part, ref)).map(row => part === 'people' ? this.resolvePerson(row.id) ?? row : row)), existing = part === 'people' && direct ? this.resolvePerson(direct.id) ?? direct : direct ?? sourceMatches[0]; check(sourceMatches.length <= 1, 'An imported identity matches multiple local records. Review duplicates first.', 409); if (!existing) { put(part, proposed, undefined, false); counts.created++ } else if (hash(importedContent(existing)) === hash(importedContent(proposed)) || direct !== undefined && hash(importedContent(direct)) === hash(importedContent(proposed)) || existing.sourceRefs.some((ref) => proposed.sourceRefs.some((next) => sourceKey(ref) === sourceKey(next) && ref.version !== undefined && ref.version === next.version))) counts.unchanged++; else { const externalId = `${part}:${existing.id}:${hash(importedContent(proposed))}`, candidate = this.rows('candidates', false).find((row) => row.externalId === externalId && row.provider === 'import-update'); if (!candidate) put('candidates', { kind: 'update', status: 'pending', provider: 'import-update', accountId: String(input.accountId ?? 'local'), externalId, payload: { collection: part, patch: raw }, targetId: existing.id, confidence: 'exact', evidence: [], sourceRefs: proposed.sourceRefs, raw: proposed.raw ?? null }, undefined, false); counts.staged++ } } } const receipt = put('imports', { provider: String(input.provider ?? 'file'), accountId: String(input.accountId ?? 'local'), name: String(input.name ?? 'CRM import'), originalAssetIds: input.originalAssetIds ?? [], status: input.status === 'failed' ? 'failed' : input.status === 'partial' || object(input.completeness) && Object.values(input.completeness).some((complete) => complete === false) || Array.isArray(input.sourceErrors) && input.sourceErrors.length ? 'partial' : 'complete', counts, errors: Array.isArray(input.sourceErrors) ? input.sourceErrors : [], ...(input.completeness === undefined ? {} : { extra: { completeness: input.completeness } }) }); output = { counts, importId: receipt.id } }
      else if (input.operation === 'merge') { check(!input.collection || ['people', 'companies'].includes(input.collection), 'Choose people or companies to merge.'); output = input.collection === 'companies' ? this.mergeCompanies(input, put, changes) : this.merge(input, put, changes) }
      else if (input.operation === 'undo_merge') output = this.undoMerge(input, put)
      else if (input.operation === 'restore_version') { check(typeof input.historyId === 'string', 'Choose a retained CRM version.'); const entry = this.get('history', String(input.historyId)); check(entry && entry.before && entry.collection !== 'history' && entry.before.id === entry.recordId, 'That CRM version is unavailable or has an invalid identity.'); const before = required(entry!.collection, entry!.recordId); check(!(['people', 'companies'].includes(entry!.collection) && before.mergedIntoId), 'Undo the merge before restoring an earlier contact version.'); output.record = put(entry!.collection, entry!.before as CrmRow, before) }
      else if (input.operation === 'prepare_campaign') { const campaign = required('campaigns', input.id); check(campaign.status === 'draft', 'Restore this campaign draft before preparing it.'); output.drafts = campaign.personIds.flatMap((id) => { const person = this.get('people', id); if (!person || person.archivedAt) return []; const company = person.companyIds.map((id) => this.get('companies', id)).find(Boolean); return [{ personId: person.id, to: person.emails[0] ?? '', subject: renderCrmTemplate(campaign.subject, person, company?.name), body: renderCrmTemplate(campaign.body, person, company?.name) }] }); output.sendingEnabled = false }
      else if (input.operation === 'recover_company_domains') {
        const counts = { examined: 0, recovered: 0 }
        for (const company of this.rows('companies', false)) {
          if (company.domain) continue
          counts.examined++
          const fields = retainedCompanyDomain(company)
          if (fields) { put('companies', fields, company); counts.recovered++ }
        }
        output.counts = counts
      }
      else if (input.operation !== 'sync_affiliation_groups') throw new CrmError('Unknown CRM command.')
      const schoolChanges = new Set<string>()
      for (const change of changes) {
        if (change.collection !== 'companies' || change.before && change.before.name === change.after.name && change.before.domain === change.after.domain &&
          change.before.organizationType === change.after.organizationType && change.before.archivedAt === change.after.archivedAt) continue
        for (const row of [change.before, change.after]) if (row) {
          const label = institutionGroup({ name: String(row.name) })
          if (label) schoolChanges.add(label)
          const domain = String(row.domain || '').toLowerCase()
          if (domain === 'columbia.edu' || domain.endsWith('.columbia.edu')) schoolChanges.add('columbia university')
          if (domain === 'mit.edu' || domain.endsWith('.mit.edu')) schoolChanges.add('massachusetts institute of technology')
        }
      }
      const affectedSchool = schoolChanges.size > 0 && this.rows('groups', false).some(group => schoolChanges.has(institutionGroup(group)))
      const allAffiliations = affectedSchool || input.operation === 'sync_affiliation_groups' || changes.some(change => change.collection === 'groups' &&
        (institutionGroup(change.before as CrmCollectionMap['groups'] | null) || institutionGroup(change.after as CrmCollectionMap['groups'])))
      const affectedPeople = allAffiliations ? this.rows('people') : [...new Set(changes.filter(change => change.collection === 'people' &&
        (change.after.affiliations || change.before?.affiliations)).map(change => change.id))].map(id => this.get('people', id)!)
      if (affectedPeople.length) {
        reconcileAffiliationGroups(this, affectedPeople, (values, previous) => { put('memberships', values, previous, !values.archivedAt) }, now)
      }
      if (changes.length) {
        if (this.onCompanyForEnrichment) for (const change of changes) {
          if (change.collection !== 'companies' || change.after.archivedAt !== null) continue
          // Employers created by a person's capture already use the initiating
          // Reader's authorization and enrich from that role's retained evidence.
          if (!change.before && change.after.sourceRefs.some(ref => ref.provider === 'profile-affiliation') &&
            (input.operation === 'link_profile_organizations' || actor === 'profile-capture')) continue
          const newSource = actor === 'local' && input.operation === 'update' && change.before &&
            (change.before.name !== change.after.name || change.before.domain !== change.after.domain || stable(change.before.urls) !== stable(change.after.urls))
          if (!change.before || newSource) this.onCompanyForEnrichment(change.id, input.requestId)
        }
        if (input.operation !== 'import') for (const change of changes.filter((change) => change.collection !== 'history')) this.put('history', createCrmRecord('history', { operation: input.operation, collection: change.collection, recordId: change.id, before: change.before, after: change.after, actor, undoOf: input.operation === 'undo_merge' ? String(input.historyId) : null }, now, randomUUID))
        const revision = this.revision() + 1; this.world.db.prepare("INSERT OR REPLACE INTO crm_state VALUES('head',?)").run(JSON.stringify({ schemaVersion: 1, revision }))
      }
      const receiptBody: CrmCommandResult = { ok: true, operation: input.operation, revision: this.revision(), ...output }; check(Buffer.byteLength(JSON.stringify(receiptBody)) <= 16 * 1024 * 1024, 'This CRM command result is too large. Use a smaller batch.'); this.world.db.prepare('INSERT INTO crm_command_receipts VALUES(?,?,?,?)').run(input.requestId, fingerprint, this.revision(), JSON.stringify(receiptBody)); return receiptBody

  }
  private *linkedCompanyRows(ids: Set<string>) {
    const matches = (id: unknown) => typeof id === 'string' && ids.has(id)
    const refers = (ref: unknown) => object(ref) && ref.type === 'company' && matches(ref.id)
    for (const collection of ['people', 'memberships', 'fieldValues', 'notes', 'tasks', 'interactions', 'relationships', 'objects'] as const) {
      for (const row of this.rows(collection)) {
        const roles = Array.isArray(row.affiliations) ? row.affiliations.filter(role => matches(role.organizationId)).length : 0
        if (roles || (row.entityType === 'company' && matches(row.entityId)) ||
            (Array.isArray(row.companyIds) && row.companyIds.some(matches)) ||
            (Array.isArray(row.entityRefs) && row.entityRefs.some(refers)) || refers(row.from) || refers(row.to)) {
          yield { collection, row, roles }
        }
      }
    }
  }

  companyMergeImpact(duplicateIds: string[]) {
    check(duplicateIds.length > 0 && duplicateIds.length <= 100, 'Choose up to 100 duplicate companies.')
    const ids = new Set(duplicateIds)
    for (const id of ids) {
      const company = this.get('companies', id)
      check(company && company.archivedAt === null && !company.mergedIntoId, 'A selected company is unavailable. Reopen the merge preview.', 409)
    }
    const counts: Record<string, number> = {}
    for (const { collection, roles } of this.linkedCompanyRows(ids)) {
      counts[collection] = (counts[collection] ?? 0) + 1
      if (roles) counts.affiliations = (counts.affiliations ?? 0) + roles
    }
    return { counts }
  }

  private mergeCompanies(input: CrmCommand, put: <K extends CrmCollection>(collection: K, data: Record<string, unknown>, previous?: CrmCollectionMap[K], validate?: boolean) => CrmCollectionMap[K], changes: Change[]) {
    check(typeof input.survivorId === 'string' && Array.isArray(input.duplicateIds) && input.duplicateIds.length > 0 && input.duplicateIds.length <= 100 && input.duplicateIds.every(id => typeof id === 'string') && object(input.expectedRevisions), 'Compare the selected companies and their current revisions before merging.')
    check(!input.patch || object(input.patch) && Object.keys(input.patch).every(key => key === 'name'), 'Only the company name can be overridden during a merge.')
    const ids = unique([String(input.survivorId), ...(input.duplicateIds as string[])])
    check(ids.length >= 2, 'Choose different companies to merge.')
    const companies = ids.flatMap(id => {
      const row = this.get('companies', id)
      return row && row.archivedAt === null && !row.mergedIntoId ? [row] : []
    })
    const expected = input.expectedRevisions as Record<string, unknown>
    if (companies.length !== ids.length || companies.some(row => row.revision !== expected[row.id])) {
      throw new CompanyMergeConflict(companies)
    }
    const survivor = companies[0], losers = new Set(ids.slice(1))
    const merged = { ...survivor, ...(input.patch ?? {}) }
    for (const key of ['emails', 'phones', 'urls', 'tags'] as const) merged[key] = unique(companies.flatMap(company => company[key]))
    merged.sourceRefs = unique(companies.flatMap(company => company.sourceRefs), sourceKey)
    if (companies.some(company => company.profileCaptureIds)) merged.profileCaptureIds = unique(companies.flatMap(company => company.profileCaptureIds ?? []))
    for (const key of ['description', 'domain', 'industry', 'logoAssetId', 'logoUrl', 'organizationType', 'tagline', 'location'] as const) if (!merged[key]) { const value = companies.find(company => !!company[key])?.[key]; if (value !== undefined) (merged as Record<string, unknown>)[key] = value }
    const saved = put('companies', merged, survivor)
    for (const company of companies.slice(1)) put('companies', { archivedAt: this.now(), mergedIntoId: saved.id }, company, false)
    const replace = (id: string) => losers.has(id) ? saved.id : id
    const ref = (value: CrmEntityRef) => value.type === 'company' ? { ...value, id: replace(value.id) } : value
    // Keep the survivor’s custom fields; archive conflicting values with their history intact.
    for (const { collection, row } of this.linkedCompanyRows(losers)) {
      const next = structuredClone(row) as unknown as Record<string, unknown>
      if (next.entityType === 'company' && typeof next.entityId === 'string' && losers.has(next.entityId)) {
        next.entityId = saved.id
        if (collection === 'memberships' && this.rows('memberships', false).some(member => member.id !== row.id && member.entityId === saved.id && member.entityType === 'company' && member.groupId === next.groupId)) next.archivedAt = this.now()
        if (collection === 'fieldValues' && this.rows('fieldValues', false).some(value => value.id !== row.id && value.entityId === saved.id && value.entityType === 'company' && value.fieldId === next.fieldId)) next.archivedAt = this.now()
      }
      if (Array.isArray(next.companyIds)) next.companyIds = unique((next.companyIds as string[]).map(replace))
      if (collection === 'people' && Array.isArray(next.affiliations)) next.affiliations = (next.affiliations as NonNullable<CrmPerson['affiliations']>).map(role => role.organizationId && losers.has(role.organizationId) ? { ...role, organizationId: saved.id } : role)
      if (Array.isArray(next.entityRefs)) next.entityRefs = unique((next.entityRefs as CrmEntityRef[]).map(ref))
      if (collection === 'relationships') {
        next.from = ref(row.from as CrmEntityRef); next.to = ref(row.to as CrmEntityRef)
        if (stable(next.from) === stable(next.to)) { next.archivedAt = this.now(); next.from = row.from; next.to = row.to }
      }
      if (stable(next) !== stable(row)) put(collection, next, row, false)
    }
    const history = createCrmRecord('history', { operation: 'merge', collection: 'companies', recordId: saved.id, before: survivor, after: saved, actor: 'local', undoOf: null, extra: { mergeChanges: changes.map(change => ({ collection: change.collection, id: change.id, before: change.before, afterRevision: change.after.revision })) } }, this.now(), randomUUID)
    this.put('history', history)
    return { record: saved, mergedId: saved.id, historyId: history.id, mergedCount: companies.length - 1 }
  }
  private merge(input: CrmCommand, put: <K extends CrmCollection>(collection: K, data: Record<string, unknown>, previous?: CrmCollectionMap[K], validate?: boolean) => CrmCollectionMap[K], changes: Change[]) {
    check(typeof input.survivorId === 'string' && Array.isArray(input.duplicateIds) && input.duplicateIds.length > 0 && input.duplicateIds.length <= 100 && input.duplicateIds.every((id) => typeof id === 'string') && object(input.expectedRevisions), 'Compare the selected contacts and their current revisions before merging.')
    const ids = unique([String(input.survivorId), ...(input.duplicateIds as string[])]); check(ids.length >= 2, 'Choose different contacts to merge.'); const people = ids.map((id) => { const row = this.get('people', id); check(row && !row.archivedAt && !row.mergedIntoId && row.revision === (input.expectedRevisions as Record<string, unknown>)[id], 'A contact changed before merging. Compare the latest details.', 409); return row! }), survivor = people[0], losers = new Set(ids.slice(1))
    const result = { ...survivor, ...(object(input.patch) ? input.patch : {}), emails: unique(people.flatMap((person) => person.emails), normalizeEmail), phones: unique(people.flatMap((person) => person.phones)), urls: unique(people.flatMap((person) => person.urls), (url) => normalizeProfileUrl(url) || url), tags: unique(people.flatMap((person) => person.tags)), companyIds: unique(people.flatMap((person) => person.companyIds)), sourceRefs: unique(people.flatMap(person => person.sourceRefs.map(ref => ({ ...ref, version: ref.version ?? 'content:' + hash(importedContent(person)) }))), sourceKey) }
    if (people.some(person => person.affiliations !== undefined)) {
      const seen = new Map<string, string>()
      result.affiliations = unique(people.flatMap(person => person.affiliations ?? []), stable).map(value => { const signature = stable(value), prior = seen.get(value.id), id = prior && prior !== signature ? `${value.id.slice(0, 120)}-${hash(value).slice(0, 24)}` : value.id; seen.set(id, signature); return { ...value, id } })
    }
    if (people.some(person => person.dismissedEducationSuggestions)) result.dismissedEducationSuggestions = unique(people.flatMap(person => person.dismissedEducationSuggestions ?? []))
    if (people.some(person => person.profileCaptureIds !== undefined)) result.profileCaptureIds = unique(people.flatMap(person => person.profileCaptureIds ?? []))
    for (const key of ['firstName', 'lastName', 'fullName', 'jobTitle', 'description', 'location', 'avatarAssetId'] as const) if (!result[key]) (result as Record<string, unknown>)[key] = people.find((person) => !!person[key])?.[key] ?? result[key]
    const saved = put('people', result, survivor); for (const person of people.slice(1)) put('people', { archivedAt: this.now(), mergedIntoId: saved.id }, person, false)
    const replace = (id: string) => losers.has(id) ? saved.id : id, refs = (values: CrmEntityRef[]) => unique(values.map((ref) => ref.type === 'person' ? { ...ref, id: replace(ref.id) } : ref))
    for (const collection of ['memberships', 'fieldValues', 'notes', 'tasks', 'interactions', 'relationships', 'objects', 'campaigns', 'sequences'] as const) for (const row of this.rows(collection, false)) {
      const next = structuredClone(row) as unknown as Record<string, unknown>; let changed = false
      if ((collection === 'memberships' || collection === 'fieldValues') && next.entityType === 'person' && typeof next.entityId === 'string' && losers.has(next.entityId)) { next.entityId = saved.id; changed = true; if (collection === 'memberships' && this.rows('memberships', false).some((member) => member.id !== row.id && member.entityId === saved.id && member.entityType === 'person' && member.groupId === next.groupId)) next.archivedAt = this.now() }
      if (Array.isArray(next.entityRefs)) { const values = refs(next.entityRefs as CrmEntityRef[]); changed ||= stable(values) !== stable(next.entityRefs); next.entityRefs = values }
      if (Array.isArray(next.personIds)) { const values = unique((next.personIds as string[]).map(replace)); changed ||= stable(values) !== stable(next.personIds); next.personIds = values }
      if (Array.isArray(next.confirmedPersonIds)) { const values = unique((next.confirmedPersonIds as string[]).map(replace)); changed ||= stable(values) !== stable(next.confirmedPersonIds); next.confirmedPersonIds = values }
      if (Array.isArray(next.mentionIds)) { const values = unique((next.mentionIds as string[]).map(replace)); changed ||= stable(values) !== stable(next.mentionIds); next.mentionIds = values }
      if (collection === 'relationships') { for (const key of ['from', 'to']) { const ref = next[key] as CrmEntityRef; if (ref.type === 'person' && losers.has(ref.id)) { next[key] = { ...ref, id: saved.id }; changed = true } } if (stable(next.from) === stable(next.to)) { next.archivedAt = this.now(); next.from = row.from; next.to = row.to } }
      if (changed) put(collection, next, row, false)
    }
    const history = createCrmRecord('history', { operation: 'merge', collection: 'people', recordId: saved.id, before: survivor, after: saved, actor: 'local', undoOf: null, extra: { mergeChanges: changes.map((change) => ({ collection: change.collection, id: change.id, before: change.before, afterRevision: change.after.revision })) } }, this.now(), randomUUID); this.put('history', history)
    return { record: saved, mergedId: saved.id, historyId: history.id, mergedCount: people.length - 1 }
  }
  private undoMerge(input: CrmCommand, put: <K extends CrmCollection>(collection: K, data: Record<string, unknown>, previous?: CrmCollectionMap[K], validate?: boolean) => CrmCollectionMap[K]) {
    check(typeof input.historyId === 'string', 'Choose the retained merge to undo.'); const history = this.get('history', String(input.historyId)), values = history?.extra?.mergeChanges
    check(history?.operation === 'merge' && Array.isArray(values) && values.length > 0, 'This merge is unavailable.'); check(!this.rows('history').some((row) => row.operation === 'undo_merge' && row.undoOf === history!.id), 'This merge was already undone.', 409)
    const changes = values as unknown as { collection: CrmCollection; id: string; before: CrmRow | null; afterRevision: number }[]
    for (const change of changes) check(isCrmCollection(change.collection) && this.get(change.collection, change.id)?.revision === change.afterRevision, 'A merged record changed later. Compare its history instead of overwriting newer edits.', 409)
    let record: CrmRow | undefined; for (const change of [...changes].reverse()) { const current = this.get(change.collection, change.id)!; const restored = put(change.collection, change.before ?? { ...current, archivedAt: this.now() }, current, false); if (change.id === history!.recordId) record = restored }
    return { record, historyId: history!.id, restoredRecords: changes.length }
  }
  stageBatch(batch: CrmConnectorBatch) {
    check(typeof batch.provider === 'string' && typeof batch.accountId === 'string' && Array.isArray(batch.candidates) && batch.candidates.length <= 10000, 'The connector candidate batch is invalid.')
    const previous = this.rows('candidates'), pending: Record<string, unknown>[] = []
    const identities = new Map<string, Set<string>>()
    const keys = (payload: Record<string, unknown>) => unique([...(Array.isArray(payload.emails) ? payload.emails : []).filter((value): value is string => typeof value === 'string').map(normalizeEmail).filter(Boolean).map(value => 'email:' + value), ...(Array.isArray(payload.urls) ? payload.urls : []).filter((value): value is string => typeof value === 'string').map(normalizeProfileUrl).filter(Boolean).map(value => 'profile:' + value)])
    for (const person of this.rows('people', false).filter(person => !person.mergedIntoId)) for (const key of keys(person)) { const matches = identities.get(key) ?? new Set<string>(); matches.add(person.id); identities.set(key, matches) }
    for (const row of batch.candidates) {
      check(object(row) && typeof row.externalId === 'string' && typeof row.kind === 'string', 'The connector candidate has no stable identity.')
      const fingerprint = hash({ kind: row.kind, externalId: row.externalId, payload: row.payload, raw: row.raw })
      const versions = previous.filter((existing) => existing.provider === batch.provider && existing.accountId === batch.accountId && existing.externalId === row.externalId && existing.kind === row.kind)
      if (versions.some((existing) => existing.extra?.connectorFingerprint === fingerprint)) continue
      const accepted = versions.findLast((existing) => existing.status === 'accepted' && existing.targetId), acceptedTarget = row.kind === 'person' && accepted?.targetId ? this.resolvePerson(accepted.targetId) : undefined
      const reasons = new Map<string, Set<string>>()
      if (row.kind === 'person' && object(row.payload) && !row.targetId && !acceptedTarget) for (const key of keys(row.payload)) for (const personId of identities.get(key) ?? []) { const found = reasons.get(personId) ?? new Set<string>(); found.add(key.startsWith('email:') ? 'matching-email' : 'matching-profile-url'); reasons.set(personId, found) }
      const matchingPersonIds = [...reasons.keys()].sort(), labels = unique([...reasons.values()].flatMap(value => [...value])).map(reason => reason === 'matching-email' ? 'exact normalized email' : 'exact normalized profile URL'), suggested = matchingPersonIds.length === 1 ? matchingPersonIds[0] : null
      const matchingEvidence = matchingPersonIds.length ? [{ label: `${matchingPersonIds.length} existing ${matchingPersonIds.length === 1 ? 'person matches' : 'people match'} ${labels.join(' or ')}. ${matchingPersonIds.length === 1 ? 'Possible identity only; compare before adding source details.' : 'Ambiguous identity; no person was selected or merged.'}` }] : []
      pending.push({ ...row, id: 'crm-candidate-' + hash({ provider: batch.provider, accountId: batch.accountId, fingerprint }), ...(accepted && !row.targetId ? { targetId: row.kind === 'person' ? acceptedTarget?.id ?? accepted.targetId : accepted.targetId } : {}), ...(matchingPersonIds.length ? { targetId: suggested, confidence: 'possible', matchingPersonIds, evidence: [...(Array.isArray(row.evidence) ? row.evidence : []), ...matchingEvidence] } : {}), ...(row.kind === 'person' && accepted ? { sourceIdentityEstablished: true } : {}), provider: batch.provider, accountId: batch.accountId, extra: { ...(object(row.extra) ? row.extra : {}), connectorFingerprint: fingerprint, ...(matchingPersonIds.length ? { matchingPersonIds, matchingPersonReasons: matchingPersonIds.map(personId => ({ personId, reasons: [...reasons.get(personId)!] })) } : {}) } })
    }
    const collections = pending.length ? { candidates: pending } : {}
    const requestId = 'connector:' + hash(batch), existingReceipt = this.world.db.prepare('SELECT body FROM crm_command_receipts WHERE id=?').get(requestId) as SqlRow | undefined
    if (existingReceipt) return { ...(JSON.parse(String(existingReceipt.body)) as CrmCommandResult), replayed: true, created: 0, unchanged: batch.candidates.length }
    const result = this.command({ requestId, operation: 'import', provider: batch.provider, accountId: batch.accountId, name: batch.name, originalAssetIds: batch.originalAssetIds, sourceErrors: batch.errors, collections })
    return { ...result, created: pending.length, unchanged: batch.candidates.length - pending.length }
  }
}
