import { expect,it } from 'vitest'
import { createShelfBook } from '../../src/bookshelf/model.ts'
import { bookNoteMatches } from '../../src/bookshelf/bookNoteMatches.ts'
import type { KnowledgeSource, SourceVersion } from '../../src/knowledge/types.ts'

const more=createShelfBook({title:'Utopia',authors:['Thomas More']})
const other=createShelfBook({title:'Utopia',authors:['Another Author']})
function match(title:string,text:string,books=[more]) {
  const source={id:'note',title,currentVersionId:'v'} as KnowledgeSource
  return bookNoteMatches(books,[source],[{id:'v',text} as SourceVersion])
}
it('connects a titled note, an explicit vault link, or an author-qualified mention',()=>{
  expect(match('Utopia','').has(more.id)).toBe(true)
  expect(match('Seminar','We discussed Utopia today.').has(more.id)).toBe(true)
  expect(match('Seminar','Read [[Books/Utopia|the book]]').has(more.id)).toBe(true)
  expect(match('Seminar','Reading Thomas More’s Utopia').has(more.id)).toBe(true)
  expect(match('Seminar','Thomas More and utopianism').size).toBe(0)
})
it('requires author evidence for books of the same name by different authors',()=>{
  expect(match('Utopia','',[more,other]).size).toBe(0)
  expect([...match('Utopia','By Thomas More',[more,other]).keys()]).toEqual([more.id])
})
