import { expect, it } from 'vitest'
import { searchMentionPeople, type MentionPerson } from '../../src/writing/crmMentionSearch.ts'
const person = (id: string, fullName: string, fields: Partial<MentionPerson> = {}): MentionPerson => ({ id, fullName, firstName: '', lastName: '', emails: [], jobTitle: '', ...fields })
const people = [person('rohan', 'Rohan Anil', { companyNames: ['Core Automation'], jobTitle: 'Founder', emails: ['ra@example.org'] }), person('jose', 'José Pérez'), person('todd', 'Todd Enkhbat')]
it('finds names in any order, accents, partial company names, roles and email', () => {
  for (const query of ['rohan', 'ANIL', 'anil rohan', 'core auto', 'founder', 'ra@example', 'roh']) expect(searchMentionPeople(people, query)[0]?.id).toBe('rohan')
  expect(searchMentionPeople(people, 'jose perez')[0]?.id).toBe('jose')
})
it('tolerates a single spelling error and returns an empty result for an unsaved person', () => {
  expect(searchMentionPeople(people, 'rohna')[0]?.id).toBe('rohan')
  expect(searchMentionPeople(people, 'rohn')[0]?.id).toBe('rohan')
  expect(searchMentionPeople(people, 'nobody in this CRM')).toEqual([])
  expect(searchMentionPeople(people.filter(person => person.id !== 'rohan'), 'rohan')).toEqual([])
})

it('keeps the best matches when broad searches exceed the menu size', () => {
  const exact = person('key', 'Zeta')
  const prefixes = Array.from({length:30}, (_,i) => person(String(i), 'Zeta Group ' + i, { company:true }))
  const many = [...prefixes, exact, person('a', 'A Zeta')]
  expect(searchMentionPeople(many, 'zeta', 2)).toEqual([exact, prefixes[0]])
  expect(searchMentionPeople(many, '')).toHaveLength(8)
})
