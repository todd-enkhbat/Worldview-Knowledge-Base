import {expect,it} from 'vitest'
import {emptyReading,decodeReading} from '../../src/reading/model.ts'
import {consolidateThinkers, hasDuplicateThinkers} from '../../src/reading/thinkerMerge.ts'
import {thinkerSuggestions} from '../../src/reading/thinkerIdentity.ts'
import {resolveTopics} from '../../src/reading/topics.ts'
it('consolidates accent variants preserving notes, relationships and old writing targets',()=>{
 const snapshot=emptyReading()
 snapshot.topics=[{id:'plain',name:'Rene Descartes',thinker:true,createdAt:1,profileNotes:[{id:'first',body:'My first note'}]}, {id:'accent',name:'René Descartes',thinker:true,createdAt:2,profileNotes:[{id:'second',body:'My second note'}],connections:[{id:'link',targetId:'other',body:'Influenced'}]}, {id:'other',name:'Hannah Arendt',thinker:true,createdAt:3,connections:[{id:'back',targetId:'accent',body:'A comparison'}]}]
 expect(consolidateThinkers(snapshot)).toBe(1)
 expect(snapshot.topics).toHaveLength(2)
 expect(snapshot.topics[0]).toMatchObject({id:'plain',name:'René Descartes',previousIds:['accent'],aliases:['Rene Descartes']})
 expect(snapshot.topics[0].profileNotes?.map(n=>n.body)).toEqual(['My first note','My second note'])
 expect(snapshot.topics[1].connections?.[0].targetId).toBe('plain')
 expect(resolveTopics([],snapshot.topics)[0].name).toBe('Hannah Arendt')
 expect(resolveTopics([],snapshot.topics).find(t=>t.id==='plain')?.aliases).toContain('accent')
 expect(decodeReading(snapshot).topics[0].previousIds).toEqual(['accent'])
 expect(thinkerSuggestions(['Rene Descartes','René Descartes'],snapshot.topics,'Rene')).toEqual(['René Descartes'])
 expect(consolidateThinkers(snapshot)).toBe(0)
})
it('does not combine names backed by different public identities or just similar names',()=>{
 const snapshot=emptyReading()
 snapshot.topics=[{id:'a',name:'John Smith',thinker:true,createdAt:1,wikidataId:'Q1'}, {id:'b',name:'John Smith',thinker:true,createdAt:2,wikidataId:'Q2'},{id:'c',name:'John Adam Smith',thinker:true,createdAt:3}]
 expect(consolidateThinkers(snapshot)).toBe(0)
})

it('follows an alias chain while retaining conflicting CRM links, even with a matching public ID', () => {
  const snapshot = emptyReading()
  snapshot.topics = [
    { id: 'a', name: 'Anna West', thinker: true, createdAt: 1, wikidataId: 'Q1', profile: { crmId: 'first' } },
    { id: 'b', name: 'Anna West', thinker: true, createdAt: 2, wikidataId: 'Q1', profile: { crmId: 'second' } },
  ]
  expect(hasDuplicateThinkers(snapshot.topics)).toBe(false)
  snapshot.topics.push(
    { id: 'c', name: 'Anne South', aliases: ['Anne North'], thinker: true, createdAt: 3, wikidataId: 'Q1', profile: { crmId: 'first' } },
    { id: 'd', name: 'Anne North', thinker: true, createdAt: 4 },
  )
  expect(hasDuplicateThinkers(snapshot.topics)).toBe(true)
  expect(consolidateThinkers(snapshot)).toBe(2)
  expect(snapshot.topics.map(t => t.id)).toEqual(['a', 'b'])
  expect(hasDuplicateThinkers(snapshot.topics)).toBe(false)
})
