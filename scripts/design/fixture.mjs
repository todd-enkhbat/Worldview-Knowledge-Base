import { createHash } from 'node:crypto'
import { buildDemoWorld } from '../../src/data/seed/demo.ts'
import { SqliteCrmStore } from '../../server/crmStore.ts'
import { defaultWritingAppearance, validateWritingDocument, writingFromPlainText } from '../../src/writing/model.ts'

const date = Date.UTC(2026, 0, 15, 12)
export function seedFixture(db, CrmStore = SqliteCrmStore) {
  db.putSettings({ T0: date, yPerYear: 12, stepsPerYear: 600, physicsSeed: 42, qualityTier: 'auto', firstRunComplete: true, lastBackupAt: date, autoBackupEnabled: false, createdAt: date, schemaVersion: 1 })
  db.putNodes(buildDemoWorld(date, date))
  const fixtureCrm = new CrmStore(db, { now: () => date })
  const create = (collection, record) => fixtureCrm.command({ requestId: 'seed-' + record.id, operation: 'create', collection, record })
  for (const density of ['compact', 'comfortable']) {
    create('groups', { id: density, name: 'Design ' + density, entityType: 'person', color: '#345f52', icon: 'leaf', appearanceDensity: density, coverStyle: 'grid', titleFont: 'serif' })
  }
  create('companies',{id:'fixture-lab',name:'Fixture Press'})
  const names = ['Ari Example', 'Болор Жишээ', 'Sol Example With A Long Hyphenated-Family-Name']
  for (let i = 0; i < 48; i++) {
    const id = 'sample-' + i
    create('people', { id, fullName: names[i] ?? 'Test Person ' + String(i).padStart(2, '0'), jobTitle: 'Research associate', emails: [id + '@example.test'] })
    for (const groupId of ['compact', 'comfortable']) create('memberships', { id: groupId + id, groupId, entityType: 'person', entityId: id })
  }
  for (const [id, columns, direction] of [['names', ['name', 'emails'], 'asc'], ['roles', ['fullName', 'jobTitle'], 'desc']]) {
    create('views', { id, name: 'By ' + id, groupId: 'compact', collection: 'people', layout: 'table', columns, sort: [{ field: 'fullName', direction }] })
  }
  const doc = validateWritingDocument({ id: 'custom-paper', title: 'Review notebook', subtitle: '', byline: '', format: 'note', createdAt: date, updatedAt: date, archivedAt: null,
    content: writingFromPlainText('A synthetic passage.\nХоёр дахь мөр.'), appearance: { ...defaultWritingAppearance(), fontFamily: 'mono', fontSize: 20, lineHeight: 1.65, pageWidth: 680, pageColor: '#faf1dc', textColor: '#352c24' } })
  db.putKv('writing.v1', { schemaVersion: 1, revision: 1, docs: [doc] })
  db.putKv('workspace.v1', { schemaVersion: 1, context: { draft: 'A first draft on Today.', quickCaptureDraft: 'A separate panel draft.' } })
  const { people, groups, views, memberships } = fixtureCrm.getSnapshot()
  const snapshot = db.readWorldSnapshot(['workspace.v1', 'writing.v1'])
  const hash = createHash('sha256').update(JSON.stringify({ snapshot, people, groups, views, memberships })).digest('hex')
  return { fixtureSha256: hash, fixtureTime: new Date(date).toISOString(), people: people.length, groups: groups.length, views: views.length }
}

