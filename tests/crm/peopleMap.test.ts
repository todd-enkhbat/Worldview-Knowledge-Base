import { expect, it } from 'vitest'
import { createCrmRecord } from '../../src/crm/model.ts'
import { buildPeopleMap, fitPeopleMap } from '../../src/crm/peopleMap.ts'
const person = (id: string, input = {}) => createCrmRecord('people', { id, fullName: id, ...input }, 1)
it('keeps every person, including isolated people, without any page or edge cap', () => {
  const people = Array.from({ length: 81 }, (_, n) => person('p' + n))
  const relationships = people.slice(1, 61).map((p, n) => createCrmRecord('relationships', { id: 'edge' + n, from: { type: 'person', id: 'p0' }, to: { type: 'person', id: p.id }, relation: 'Knows', confirmed: true }, 1))
  const map = buildPeopleMap(people, [], relationships)
  expect(map.nodes.filter(node => node.kind === 'person')).toHaveLength(81)
  expect(map.edges).toHaveLength(60)
  expect(map.isolated).toBe(20)
  expect(new Set(map.nodes.map(node => `${node.x},${node.y}`)).size).toBe(map.nodes.length)
  for (const node of map.nodes) { expect(node.x).toBeGreaterThan(0); expect(node.y).toBeGreaterThan(0); expect(node.x).toBeLessThan(map.bounds.width); expect(node.y).toBeLessThan(map.bounds.height) }
  expect(buildPeopleMap(people, [], relationships).nodes).toEqual(map.nodes)
  const view = fitPeopleMap(map.bounds, 1000, 600)
  expect(map.bounds.width * view.scale).toBeLessThanOrEqual(1000)
  expect(map.bounds.height * view.scale).toBeLessThanOrEqual(600)
})
it('uses labeled organization hubs without implying personal relationships or connecting unrelated group members', () => {
  const company = createCrmRecord('companies', { id: 'columbia', name: 'Columbia University' }, 1)
  const people = [person('employee', { companyIds: ['columbia'] }), person('student', { affiliations: [{ id: 'school', kind: 'education', organization: 'Columbia University', evidence: [] }] }), person('unconnected')]
  const map = buildPeopleMap(people, [company], [])
  expect(map.nodes).toHaveLength(4)
  expect(map.edges.map(edge => edge.kind)).toEqual(['organization', 'organization'])
  expect(map.edges.every(edge => edge.to === 'organization:columbia')).toBe(true)
  expect(map.neighbors.get('unconnected')!.size).toBe(0)
  expect(map.neighbors.get('employee')!.has('student')).toBe(false)
  expect(map.isolated).toBe(1)
})
it('excludes unconfirmed relationships and treats shared event attendance as context', () => {
  const people = [person('a'), person('b')]
  const pending = createCrmRecord('relationships', { id: 'pending', from: { type: 'person', id: 'a' }, to: { type: 'person', id: 'b' }, confirmed: false }, 1)
  const event = createCrmRecord('interactions', { id: 'meeting', title: 'Space event', type: 'event', personIds: ['a', 'b'], attendanceConfirmed: false }, 1)
  expect(buildPeopleMap(people, [], [pending]).edges).toHaveLength(0)
  const map = buildPeopleMap(people, [], [pending], [event])
  expect(map.edges).toHaveLength(2)
  expect(map.edges.every(edge => edge.kind === 'event' && edge.label.includes('unconfirmed'))).toBe(true)
})
