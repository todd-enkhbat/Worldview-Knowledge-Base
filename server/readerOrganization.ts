import { employmentTitleKey, preferredEmploymentTitles } from '../src/crm/employmentTitles.ts'
import { employmentStatus } from '../src/crm/affiliationStatus.ts'
import { organizationNameKey, organizationUrlKey } from './crmOrganizations.ts'
import { normalizeChannels } from '../src/crm/contactChannels.ts'
import { companyDomain, savedCompanyDomain } from './crmCompanySuggestions.ts'
import { readerEnrichmentEvidence } from './readerEnrichment.ts'
import type { SqliteCrmStore } from './crmStore.ts'
import type { CrmCommand, CrmPerson, CrmAffiliation, CrmInteraction, CrmNote, CrmTask } from '../src/crm/types.ts'
import { normalizeProfileUrl } from '../src/crm/model.ts'

const textFields = new Set(['name', 'fullName', 'firstName', 'lastName', 'jobTitle', 'description', 'domain', 'industry', 'tagline', 'location', 'organizationType', 'status', 'employeeRange', 'lastFundingDate'])
const listFields = new Set(['emails', 'phones', 'urls', 'tags', 'addresses'])
const numericFields = new Set(['foundationYear', 'fundingRaised'])
const companyFields = new Set([...textFields, ...listFields, ...numericFields].filter(field => !['fullName','firstName','lastName','jobTitle'].includes(field)))
const personFields = new Set(['fullName','firstName','lastName','jobTitle','description','location','emails','phones','urls','tags','status','addresses'])

// Reader edits use a single affiliation ID. Keep the source rows in storage and
// resolve that ID to the equivalent current roles for edit, removal and undo.
function readerRoleGroups(roles: CrmAffiliation[]) {
  const groups = new Map<string, CrmAffiliation[]>()
  for (const role of roles) {
    const title = employmentTitleKey(role.role ?? '')
    const org = role.organizationId ? 'id:' + role.organizationId : role.organizationUrl
      ? 'url:' + organizationUrlKey(role.organizationUrl) + ':' + organizationNameKey(role.organization) : 'name:' + organizationNameKey(role.organization)
    const key = role.kind === 'employment' && employmentStatus(role) === 'current' && title
      ? JSON.stringify([org,title]) : 'row:' + role.id
    const group = groups.get(key)
    if (group) group.push(role)
    else groups.set(key,[role])
  }
  return [...groups.values()]
}

function valid(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

export function readerOrganization(store: SqliteCrmStore, id: string, input: Record<string, unknown>, now: number, changed: () => void, type: 'person' | 'company' = 'company'): Record<string, unknown> {
  const collection = type === 'company' ? 'companies' : 'people'
  const editable = type === 'company' ? companyFields : personFields
  const record = store.get(collection, id)
  valid(record && !record.mergedIntoId && (record.archivedAt === null || input.action === undefined || input.action === 'restore-record' || input.action === 'trash-record'), 'Restore this record from CRM Trash before editing it.')
  const entity = { type, id }
  const personSummary = (person: {id: string; fullName: string; firstName: string; lastName: string; jobTitle: string; avatarAssetId?: string | null}) =>
    ({ id: person.id, name: person.fullName || [person.firstName, person.lastName].filter(Boolean).join(' '), jobTitle: person.jobTitle, ...(person.avatarAssetId ? { avatarAssetId: person.avatarAssetId } : {}) })

  if (input.action === 'find-people') {
    valid(type === 'company', 'Choose an organization to link people.')
    const q = typeof input.query === 'string' ? input.query.trim() : ''
    valid(q.length >= 2 && q.length <= 120, 'Enter at least two characters of a name.')
    return { people: store.list('people', { q, limit: 12 }).rows.filter(person => !person.mergedIntoId).map(personSummary) }
  }

  const { related, record: resolved } = store.detail(collection, id, { writingBacklinks: false })
  const groups = readerRoleGroups((resolved as CrmPerson).affiliations ?? [])
  const groupIds = (roleId: string, rows = groups) => new Set(rows.find(group => group.some(role => role.id === roleId))?.map(role => role.id) ?? [roleId])
  const membershipFields = related.fields.filter(field => field.entityType === type && !field.archivedAt)
  if (input.action !== undefined) {
    const requestId = input.requestId
    valid(typeof requestId === 'string' && /^[a-f0-9-]{36}$/i.test(requestId), 'The editor needs a new request.')
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    let command: CrmCommand
    switch (input.action) {
      case 'review-education':
        valid(type === 'person' && Number.isInteger(input.revision), 'Refresh the contact before reviewing a school.')
        command = { requestId, operation: 'review_education', id, expectedRecordRevision: Number(input.revision), suggestionId: input.suggestionId, decision: input.decision }
        break
      case 'remove-affiliation': {
        valid(type === 'person' && Number.isInteger(input.revision), 'Reload this contact before removing a company or school.')
        const retained = store.detail('people', id, { writingBacklinks: false }).related.history.find(entry => entry.operation === 'update' && entry.before?.revision === input.revision && (entry.before as CrmPerson).affiliations?.some(role => role.id === input.affiliationId))
        const person = ((record as CrmPerson).affiliations?.some(role => role.id === input.affiliationId) ? record : retained?.before ?? record) as CrmPerson
        const roles = person.affiliations ?? [], role = roles.find(value => value.id === input.affiliationId)
        valid(role, 'This company or school entry is no longer on the contact.')
        const removed = groupIds(role.id, person === record ? groups : readerRoleGroups(roles))
        const affiliations = roles.filter(value => !removed.has(value.id))
        const companyIds = person.companyIds.filter(id => id !== role.organizationId || affiliations.some(value => value.organizationId === id && value.kind === 'employment' && value.current))
        command = { requestId, operation: 'update', collection: 'people', id, expectedRecordRevision: Number(input.revision), patch: { affiliations, companyIds } }
        break
      }
      case 'undo-affiliation-removal': {
        const history = typeof input.historyId === 'string' ? store.get('history', input.historyId) : undefined
        valid(type === 'person' && history && history.collection === 'people' && history.recordId === id && history.operation === 'update' && history.before, 'Choose a removed entry from this contact.')
        command = { requestId, operation: 'restore_version', historyId: history.id, expectedRecordRevision: Number(input.revision) }
        break
      }
      case 'trash-record':
      case 'restore-record':
        valid(Number.isInteger(input.revision), 'Reload the record before deleting or restoring it.')
        command = { requestId, operation: input.action === 'trash-record' ? 'archive' : 'restore', collection, id, expectedRecordRevision: Number(input.revision) }
        break
      case 'delete-activity':
      case 'restore-activity': {
        valid(input.collection === 'notes' || input.collection === 'tasks' || input.collection === 'interactions', 'Choose a note, interaction or task.')
        const row = typeof input.activityId === 'string' ? store.get(input.collection, input.activityId) : undefined
        valid(row && (input.collection !== 'interactions' ? (row as CrmNote | CrmTask).entityRefs.some(ref => ref.type === type && ref.id === id) : type === 'person' ? (row as CrmInteraction).personIds.includes(id) : (row as CrmInteraction).companyIds.includes(id)), 'This activity does not belong to this record.')
        valid(Number.isInteger(input.revision), 'Reload the activity before deleting or restoring it.')
        command = { requestId, operation: input.action === 'delete-activity' ? 'archive' : 'restore', collection: input.collection, id: row.id, expectedRecordRevision: Number(input.revision) }
        break
      }
      case 'affiliation': {
        valid(type === 'person' && Number.isInteger(input.revision), 'Choose a contact and reload its latest details.')
        valid(input.kind === 'education' || input.kind === 'employment', 'Choose a company or school.')
        valid(typeof input.organization === 'string' && input.organization.trim() && input.organization.length <= 1000, 'Enter a company or school name.')
        const person = record as CrmPerson
        const roles = person.affiliations ?? []
        const existing = roles.find(role => role.id === (input.affiliationId ?? requestId))
        valid(input.affiliationId === undefined || existing && existing.kind === input.kind, 'This affiliation changed. Reopen the contact before editing it.')
        let name = input.organization.trim()
        const domain = companyDomain(input.organizationUrl)
        const selected = typeof input.organizationId === 'string' ? store.get('companies', input.organizationId) : undefined
        valid(input.organizationId === undefined || selected && !selected.archivedAt && !selected.mergedIntoId, 'Choose an active company.')
        if (selected) name = selected.name
        const same = existing?.organization === name
        const matches = store.rows('companies', false).filter(company => !company.mergedIntoId && company.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())
        let organizationId = selected?.id ?? (same ? existing.organizationId : matches.length === 1 ? matches[0].id : undefined)
        if (!organizationId && domain) {
          const byDomain = store.rows('companies', false).filter(company => !company.mergedIntoId && savedCompanyDomain(company) === domain)
          valid(byDomain.length <= 1, 'Several saved companies share this website. Choose one from the suggestions.')
          organizationId = byDomain[0]?.id
          if (!organizationId) {
            valid(person.revision === input.revision || existing?.id === requestId, 'This contact changed. Reopen its details before saving.')
            organizationId = 'reader-company:' + requestId
            if (!store.get('companies', organizationId)) store.command({ requestId: requestId + ':company', operation: 'create', collection: 'companies', record: { id: organizationId, name, domain, urls: ['https://' + domain], logoUrl: 'https://' + domain + '/favicon.ico' } }, 'reader-organization')
          }
        }
        const role: CrmAffiliation = { ...existing, id: existing?.id ?? requestId, kind: input.kind,
          organization: name, evidence: same ? existing.evidence : [],
          ...(input.kind === 'employment' && !existing ? { current: true } : {}),
        }
        if (organizationId) role.organizationId = organizationId
        else delete role.organizationId
        if (!same) {
          delete role.organizationUrl
          delete role.organizationLogoUrl
          delete role.excerpt
        }
        if (selected || domain) {
          const company = organizationId ? store.get('companies', organizationId) : undefined
          const website = companyDomain(company?.domain) || domain
          if (website) role.organizationUrl = 'https://' + website
          if (company?.logoUrl) role.organizationLogoUrl = company.logoUrl
        }
        const editing = existing && groupIds(existing.id)
        const affiliations = existing ? roles.map(value => {
          if (!editing?.has(value.id)) return value
          if (value.id === existing.id) return role
          const updated = { ...value, organization: role.organization }
          for (const field of ['organizationId','organizationUrl','organizationLogoUrl'] as const) {
            if (role[field]) updated[field] = role[field]
            else delete updated[field]
          }
          if (!same) { updated.evidence = []; delete updated.excerpt }
          return updated
        }) : [...roles, role]
        const companyIds = person.companyIds.filter(id => id !== existing?.organizationId || affiliations.some(value => value.organizationId === id && value.kind === 'employment' && value.current))
        if (organizationId && role.kind === 'employment' && role.current && !companyIds.includes(organizationId)) companyIds.push(organizationId)
        command = { requestId, operation: 'update', collection: 'people', id, expectedRecordRevision: Number(input.revision), patch: { affiliations, companyIds } }
        break
      }
      case 'edit': {
        valid(Number.isInteger(input.revision), 'Reload the latest details before saving.')
        valid(input.patch && typeof input.patch === 'object' && !Array.isArray(input.patch), 'Choose details to save.')
        const patch = Object.fromEntries(Object.entries(input.patch).map(([key, value]) => {
          valid(editable.has(key), 'This field cannot be edited from Reader.')
          if (textFields.has(key)) {
            valid(typeof value === 'string' && value.length <= (key === 'description' ? 12000 : 500), 'Check the length of the field.')
            if (key === 'lastFundingDate' && value) valid(/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value, 'Choose a valid funding date.')
            if (key === 'name') valid(value.trim(), 'Enter the organization name.')
          }
          if (listFields.has(key)) valid(Array.isArray(value) && value.length <= 64 && value.every(item => typeof item === 'string' && item.length <= 2048 && (key !== 'urls' || !!normalizeProfileUrl(item))), 'Enter one valid value per line. Websites need https:// or http://.')
          if (numericFields.has(key)) valid(value === null || typeof value === 'number' && Number.isFinite(value) && (key === 'foundationYear' ? Number.isInteger(value) && value >= 1 && value <= 9999 : value >= 0), 'Enter a valid number.')
          return [key, ['emails', 'phones', 'urls'].includes(key) && Array.isArray(value) ? normalizeChannels(key as 'emails' | 'phones' | 'urls', value as string[]) : value]
        }))
        command = { requestId, operation: 'update', collection, id, expectedRecordRevision: Number(input.revision), patch }
        break
      }
      case 'group': {
        const group = typeof input.groupId === 'string' ? store.get('groups', input.groupId) : undefined
        valid(group && !group.archivedAt && store.groupSupports(group, type), 'Choose an available organization group.')
        command = { requestId, operation: 'membership', groupId: group.id, entity, remove: input.remove === true }
        break
      }
      case 'field': {
        const field = membershipFields.find(field => field.id === input.fieldId)
        valid(field, 'Join the field’s group before editing it.')
        valid(Number(input.revision) === (related.fieldValues.find(value => value.fieldId === field.id)?.revision ?? 0), 'This field changed. Reopen Reader before saving.')
        command = { requestId, operation: 'set_field', fieldId: field.id, entity, value: input.value }
        break
      }
      case 'note':
        valid(typeof input.body === 'string' && input.body.trim() && input.body.length <= 12000, 'Enter a note of up to 12,000 characters.')
        command = { requestId, operation: 'comment', record: { body: input.body.trim(), ...(input.bodyFormat === 'markdown' ? { bodyFormat: 'markdown' } : {}), entityRefs: [entity] } }
        break
      case 'task':
      case 'interaction': {
        valid(title && title.length <= 300, 'Enter a title of up to 300 characters.')
        const date = input.date === null ? null : Number(input.date)
        valid(date === null || typeof input.date === 'number' && Number.isFinite(date) && Math.abs(date) <= 8.64e15, 'Choose a valid date.')
        const bodyFormat = input.bodyFormat === 'markdown' ? { bodyFormat: 'markdown' } : {}
        valid(input.body === undefined || typeof input.body === 'string' && input.body.length <= 12000, 'Enter context of up to 12,000 characters.')
        const body = typeof input.body === 'string' ? input.body.trim() : ''
        if (input.action === 'task') command = { requestId, operation: 'create', collection: 'tasks', record: { title, body, ...bodyFormat, dueAt: date, entityRefs: [entity] } }
        else {
          const kind = typeof input.kind === 'string' && ['event', 'meeting', 'call', 'email', 'message', 'introduction'].includes(input.kind) ? input.kind : 'meeting'
          command = { requestId, operation: 'log_reader_interaction', record: { title, body, ...bodyFormat, type: kind, companyIds: type === 'company' ? [id] : [], personIds: type === 'person' ? [id] : [], startAt: date } }
        }
        break
      }
      case 'complete-task': {
        const task = related.tasks.find(task => task.id === input.taskId)
        valid(task && task.revision === input.revision, 'The task changed. Reopen Reader to see the latest version.')
        command = { requestId, operation: 'complete_task', id: task.id, expectedRecordRevision: task.revision, completed: !task.completedAt }
        break
      }
      case 'link-person': {
        valid(type === 'company', 'Choose an organization to link people.')
        const person = typeof input.personId === 'string' ? store.get('people', input.personId) : undefined
        valid(person && !person.archivedAt && !person.mergedIntoId, 'Choose an existing active contact.')
        command = { requestId, operation: 'update', collection: 'people', id: person.id, expectedRecordRevision: person.revision, patch: { companyIds: [...new Set([...person.companyIds, id])] } }
        break
      }
      default:
        throw new Error('Choose a supported organization action.')
    }
    const result = store.command(command, 'reader-organization')
    if (!result.replayed) changed()
    const updated = readerOrganization(store, id, {}, now, changed, type)
    if (input.action === 'remove-affiliation') {
      const history = store.detail('people', id, { writingBacklinks: false }).related.history.find(entry => entry.operation === 'update' && entry.after?.revision === result.record?.revision)
      return { ...updated, ...(history ? { undo: { action: 'undo-affiliation-removal', historyId: history.id, revision: result.record!.revision } } : {}) }
    }
    if (input.action === 'delete-activity') return { ...updated, undo: { action: 'restore-activity', collection: input.collection, activityId: input.activityId, revision: result.record!.revision } }
    return updated
  }

  const roster = related.companyRoster
  const people = new Map((roster ? [...roster.current, ...roster.former, ...roster.education, ...roster.other] : []).map(person => [person.id, personSummary(person)]))
  return {
    deleted: record.archivedAt !== null,
    record: Object.fromEntries(Object.entries(record).filter(([key]) => editable.has(key) || ['id','revision','createdAt','updatedAt','createdBy','archivedAt'].includes(key))),
    evidence: readerEnrichmentEvidence(record),
    educationSuggestions: related.educationSuggestions,
    memberships: related.memberships.map(member => ({ id: member.groupId, createdAt: member.createdAt, createdBy: member.createdBy })),
    groups: store.rows('groups', false).filter(group => store.groupSupports(group, type)).map(group => ({ id: group.id, name: group.name, emoji: group.emoji })),
    people: [...people.values()],
    connections: type === 'person' ? [...new Map([...related.companies, ...(related.affiliationOrganizations || [])].map(company => [company.id, { id: company.id, name: company.name, type: company.organizationType, logoUrl: company.logoUrl || '', logoAssetId: company.logoAssetId }])).values()] : [],
    affiliations: groups.map(group => {
      const first = group[0]
      return group.length === 1 ? first : { ...first, role: preferredEmploymentTitles(group.map(row => row.role!))[0] }
    }),
    history: related.history.map(({ id, actor, operation, createdAt }) => ({ id, actor, operation, createdAt })),
    fields: membershipFields.map(field => {
      const saved = related.fieldValues.find(value => value.fieldId === field.id)
      return { id: field.id, name: field.name, type: field.type, options: field.options, value: saved?.value, revision: saved?.revision ?? 0 }
    }),
    notes: related.notes.map(({ id, body, authorName, createdAt, revision }) => ({ id, body, authorName, createdAt, revision })),
    tasks: related.tasks.map(({ id, title, body, dueAt, completedAt, revision }) => ({ id, title, body, dueAt, completedAt, revision })),
    interactions: related.interactions.map(({ id, title, body, type, startAt, status, revision }) => ({ id, title, body, type, startAt, status, revision })),
  }
}
