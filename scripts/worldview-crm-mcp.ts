/** Local Codex access to the selected Worldview workspace over MCP stdio. */
import { realpathSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { employmentStatus } from '../src/crm/affiliationStatus.ts'
import { calendarInteraction, confirmedAttendees } from '../src/crm/calendarDate.ts'
import type { CrmCompany, CrmGroup, CrmInteraction, CrmPerson } from '../src/crm/types.ts'

const databasePath = process.argv[2]
if (!databasePath || realpathSync(databasePath) !== databasePath || !statSync(databasePath).isFile()) {
  throw new Error('Pass the canonical path to the existing Worldview SQLite database.')
}

const db = new DatabaseSync(databasePath, { readOnly: true, allowExtension: false, timeout: 2000 })
db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;')
db.prepare('SELECT id, body FROM crm_rows LIMIT 0').all()

const server = new McpServer({ name: 'worldview-crm', version: '1.0.0' })
const activeRows = db.prepare('SELECT body FROM crm_rows WHERE collection = ? AND archived = 0 ORDER BY ord, id')
const rowById = db.prepare('SELECT body FROM crm_rows WHERE collection = ? AND id = ? AND archived = 0')
const membershipRows = db.prepare(`SELECT m.entity_id AS entityId, g.body AS groupBody FROM crm_rows m
  JOIN crm_rows g ON g.id = m.group_id AND g.collection = 'groups' AND g.archived = 0
  WHERE m.collection = 'memberships' AND m.archived = 0 AND json_extract(m.body, '$.entityType') = ?`)

const rows = <Row>(collection: string) => activeRows.all(collection).map(row => JSON.parse(String(row.body)) as Row)
const reply = (data: Record<string, unknown>) => ({
  structuredContent: data,
  content: [{ type: 'text' as const, text: JSON.stringify(data) }],
})
const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase('en').trim()

server.registerTool('search_crm', {
  description: 'Search active Worldview people or companies by names, roles, descriptions, tags, groups, and linked firms. An empty query lists records.',
  inputSchema: {
    collection: z.enum(['people', 'companies']).default('people'),
    query: z.string().max(500).default(''),
    group: z.string().max(200).optional(),
    companyId: z.string().min(1).max(200).optional(),
    limit: z.number().int().min(1).max(100).default(25),
    offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, ({ collection, query, group, companyId, limit, offset }) => {
  if (companyId && collection !== 'people') throw new Error('companyId is a filter for people.')
  const companies = rows<CrmCompany>('companies').map(company => ({
    id: company.id, name: company.name, industry: company.industry, description: company.description,
    tagline: company.tagline, tags: company.tags,
  }))
  const companyById = new Map(companies.map(company => [company.id, company]))
  const groupNames = new Map<string, string[]>()
  for (const row of membershipRows.iterate(collection === 'people' ? 'person' : 'company')) {
    const id = String(row.entityId)
    const name = (JSON.parse(String(row.groupBody)) as CrmGroup).name
    const names = groupNames.get(id) ?? []
    names.push(name)
    groupNames.set(id, names)
  }

  const people = () => rows<CrmPerson>('people')
    .filter(person => !person.mergedIntoId && (!companyId || person.companyIds.includes(companyId)))
    .map(person => ({
      id: person.id, name: person.fullName.trim() || `${person.firstName} ${person.lastName}`.trim(),
      jobTitle: person.jobTitle, description: person.description, tags: person.tags,
      companies: person.companyIds.flatMap(id => {
        const company = companyById.get(id)
        return company ? [company] : []
      }),
      affiliations: (person.affiliations ?? []).filter(role => role.kind !== 'education').map(role => ({
        organization: role.organization, role: role.role, status: employmentStatus(role),
      })),
    }))
  const needle = normalize(query)
  const groupName = group && normalize(group)
  const matched = (collection === 'people' ? people() : companies)
    .map(record => ({ ...record, groups: groupNames.get(record.id) ?? [] }))
    .filter(record => (!groupName || record.groups.some(name => normalize(name) === groupName))
      && (!needle || normalize(JSON.stringify(record)).includes(needle)))
  const page = matched.slice(offset, offset + limit)
  return reply({ collection, rows: page, total: matched.length, nextOffset: offset + page.length < matched.length ? offset + page.length : null })
})

const interactionRows = db.prepare(`SELECT json_object(
    'id', r.id, 'title', json_extract(r.body, '$.title'), 'type', json_extract(r.body, '$.type'),
    'occurredAt', json_extract(r.body, '$.occurredAt'), 'startAt', json_extract(r.body, '$.startAt'),
    'attendanceConfirmed', json_extract(r.body, '$.attendanceConfirmed'), 'personIds', json_extract(r.body, '$.personIds'),
    'confirmedPersonIds', json_extract(r.body, '$.confirmedPersonIds'), 'companyIds', json_extract(r.body, '$.companyIds')
  ) AS body FROM crm_rows r WHERE r.collection = 'interactions' AND r.archived = 0
    AND json_extract(r.body, '$.status') = 'logged'
    AND (EXISTS (SELECT 1 FROM json_each(r.body, '$.personIds') WHERE value = ?)
      OR EXISTS (SELECT 1 FROM json_each(r.body, '$.companyIds') WHERE value = ?))`)

server.registerTool('recent_crm_interactions', {
  description: 'Return the newest dated, logged interactions for a Worldview contact or company. Calendar events require confirmed attendance.',
  inputSchema: {
    collection: z.enum(['people', 'companies']).default('people'),
    id: z.string().min(1).max(200),
    limit: z.number().int().min(1).max(50).default(10),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, ({ collection, id, limit }) => {
  const entry = rowById.get(collection, id)
  if (!entry || (JSON.parse(String(entry.body)) as CrmPerson).mergedIntoId) throw new Error('Active CRM record not found.')
  const now = Date.now()
  const interactions = interactionRows.all(collection === 'people' ? id : null, collection === 'companies' ? id : null)
    .flatMap(entry => {
      const row = JSON.parse(String(entry.body)) as CrmInteraction
      const date = row.occurredAt ?? row.startAt
      if (typeof date !== 'number' || !Number.isFinite(date) || date > now) return []
      if (calendarInteraction(row) && (!row.attendanceConfirmed || collection === 'people' && !confirmedAttendees(row).includes(id))) return []
      return [{ id: row.id, type: row.type, title: row.title, date }]
    })
    .sort((a, b) => b.date - a.date || a.id.localeCompare(b.id))
  return reply({ collection, id, interactions: interactions.slice(0, limit) })
})

await server.connect(new StdioServerTransport())
