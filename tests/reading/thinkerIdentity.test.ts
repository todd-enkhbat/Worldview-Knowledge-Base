import { describe, expect, it } from 'vitest'
import { createThinkerResolver, resolveThinker, thinkerNamesMatch } from '../../src/reading/thinkerIdentity.ts'
import type { ReadingTopic } from '../../src/reading/types.ts'
const topic = (name: string, id = name): ReadingTopic => ({id,name,thinker:true,createdAt:1})
describe('philosopher identity', () => {
 it('resolves Avicenna, transliterations and the full name to one retained profile', () => {
  const saved = topic('Ibn Sina')
  for (const name of ['Avicenna','IBN SINNA','Ibn-Sīnā','Abū-ʿAlī al-Ḥusayn ibn-ʿAbdallāh Ibn-Sīnā']) expect(resolveThinker(name,[saved])).toBe(saved)
 })
 it('resolves initials, accents and omitted middle names in either direction', () => {
  expect(resolveThinker('Georg Hegel',[topic('Georg Wilhelm Friedrich Hegel')])?.name).toBe('Georg Wilhelm Friedrich Hegel')
  expect(resolveThinker('Willard Van Orman Quine',[topic('W. V. O. Quine')])?.name).toBe('W. V. O. Quine')
  expect(thinkerNamesMatch('Soren Kierkegaard','Søren Kierkegaard')).toBe(false)
  expect(thinkerNamesMatch('Rene Descartes','René Descartes')).toBe(true)
 })
 it('uses user or enriched aliases', () => {
  expect(resolveThinker('A. J. Ayer',[{...topic('Alfred Jules Ayer'),aliases:['Freddie Ayer']}])?.name).toBe('Alfred Jules Ayer')
  expect(resolveThinker('Freddie Ayer',[{...topic('Alfred Jules Ayer'),aliases:['Freddie Ayer']}])?.name).toBe('Alfred Jules Ayer')
 })
 it('does not silently resolve ambiguous names or conflicting middle names', () => {
  expect(resolveThinker('John Smith',[topic('John Adam Smith'),topic('John Benjamin Smith')])).toBeUndefined()
  expect(thinkerNamesMatch('John Adam Smith','John Benjamin Smith')).toBe(false)
  expect(resolveThinker('Smith',[topic('John Smith')])).toBeUndefined()
  expect(resolveThinker('Ibn Sina',[topic('Ibn Sina','one'),topic('Avicenna','two')])?.id).toBe('one')
 })
})

it('returns the same author as a full scan including aliases, collisions and ambiguous initials', () => {
  const topics = [topic('John Adam Smith'), topic('John Benjamin Smith'), topic('Ibn Sina'),
    { ...topic('René Descartes'), aliases: ['Renatus Cartesius'] }, topic('Georg Wilhelm Friedrich Hegel'),
    { ...topic('Mary West', 'early'), wikidataId: 'Q1' }, { ...topic('Mary West', 'late'), wikidataId: 'Q2' }]
  const lookup = createThinkerResolver(topics)
  for (const name of ['John Smith', 'J. A. Smith', 'Smith', 'Ibn-Sīnā', 'Avicenna', 'Rene Descartes', 'R. Cartesius', 'Georg Hegel', 'Mary West', 'Plato']) {
    expect(lookup(name)).toBe(resolveThinker(name, topics))
  }
})
