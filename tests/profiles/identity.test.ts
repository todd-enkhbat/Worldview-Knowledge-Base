import { existsSync } from 'node:fs'
import { portraitCollection } from '../../src/reading/portraitCollection.ts'
import { thinkerPortrait } from '../../src/reading/thinkerPortraits.ts'
import { changeTags } from '../../src/profiles/tags.ts'
import { expect, it } from 'vitest'
import { createShelfBook } from '../../src/bookshelf/model.ts'
import { biography, directory, filterFiles } from '../../src/profiles/directory.ts'
import { authorKey, peopleIndex } from '../../src/profiles/identity.ts'
import { mentionExcerpts } from '../../src/profiles/mentions.ts'
import { buildNameIndex, nameChoices } from '../../src/profiles/mentionIndex.ts'
import { buildGraphModel } from '../../src/reading/graphModel.ts'
import { decodeReading, emptyReading } from '../../src/reading/model.ts'
import { consolidateThinkers } from '../../src/reading/thinkerMerge.ts'
import { resolveTopics } from '../../src/reading/topics.ts'
import type { ReadingTopic } from '../../src/reading/types.ts'
import type { MentionPerson } from '../../src/writing/crmMentionSearch.ts'
import { defaultWritingAppearance } from '../../src/writing/model.ts'
import type { WritingDocument } from '../../src/writing/types.ts'
import { graph2dHref } from '../../src/world/spatialGraph.ts'

const thinker:ReadingTopic = {id:'writer',createdAt:5,thinker:true,name:'Robert A.F. Thurman',aliases:['Robert Thurman'],previousIds:['old']}
const author = createShelfBook({title:'Sample volume',authors:[thinker.name]})
const person = (id:string,fullName='Robert Thurman'):MentionPerson => ({id,fullName,firstName:'',lastName:'',emails:[],jobTitle:''})

it('unifies exact aliases, books, previous IDs and both mention pickers without mutating the source records',()=>{
  const contact = person('c')
  const files = peopleIndex([thinker],[author],[contact])
  expect(files.people).toHaveLength(1)
  for (const key of ['topic:old','topic:writer',authorKey(thinker.name),'crm:c']) expect(files.byKey.get(key)).toBe(files.people[0])
  expect(thinker.profile).toBeUndefined()
  const lookup=buildNameIndex([thinker],[author],[contact])
  const [single]=nameChoices(lookup,'Robert Thurman',false)
  const [double]=nameChoices(lookup,'Robert Thurman',true)
  expect(single.id).toBe('c')
  expect(single.file).toBe(double.file)
  expect(double.file?.topic?.id).toBe('writer')
  expect(nameChoices(lookup,'Robert A.F.',false)[0].id).toBe('c')
  expect(nameChoices(lookup,'Robert Thurman',true)).toHaveLength(1)
})

it('keeps namesakes, single names, initials, companies and explicitly separated records distinct',()=>{
  const contacts=[person('a'),person('b'),{...person('company'),company:true}]
  const files=peopleIndex([thinker],[],contacts)
  expect(files.people).toHaveLength(3)
  expect(files.byKey.get('topic:writer')?.candidates).toHaveLength(2)
  expect(files.byKey.get('topic:writer')?.contact).toBeUndefined()
  expect(peopleIndex([thinker],[],[person('c','R Thurman')]).people).toHaveLength(2)
  expect(peopleIndex([{...thinker,name:'Aristotle'}],[],[person('c','Aristotle')]).people).toHaveLength(2)
  expect(peopleIndex([{...thinker,profile:{crmId:null}}],[],[person('c')]).people).toHaveLength(2)
  const pinned = peopleIndex([{...thinker,profile:{crmId:'b'}}],[],[person('a'),person('b','New Name')])
  expect(pinned.byKey.get('crm:b')?.topic?.id).toBe('writer')
  expect(pinned.byKey.get('crm:a')?.topic).toBeUndefined()
})

it('supports private contacts from either picker without inserting company matches in the double picker',()=>{
  const index=buildNameIndex([],[],[person('new'),{...person('org','Example Company'),company:true}])
  expect(nameChoices(index,'Robert',true)[0].id).toBe('new')
  expect(nameChoices(index,'Example',true)[0].company).toBeFalsy()
  expect(nameChoices(index,'Example',false)[0].company).toBe(true)
})

it('projects each writing atom to the same graph target with exact passage destinations and an unannotated book',()=>{
  const doc:WritingDocument={id:'d',title:'Notes',archivedAt:null,subtitle:'',byline:'',format:'note',appearance:defaultWritingAppearance(),createdAt:1,updatedAt:1,content:{type:'doc',content:[{type:'paragraph',content:[
    {type:'crmMention',attrs:{personId:'c',mentionId:'x',label:'Robert Thurman'}},
    {type:'writingTopicLink',attrs:{topicId:'old',thinker:true,mentionId:'y',label:thinker.name}},
  ]}]}}
  const excerpts=mentionExcerpts([doc],[author],{topics:['writer','old'],contact:'c'})
  expect(excerpts).toHaveLength(1)
  expect(excerpts[0].parts.filter(p=>typeof p!=='string').map(p=>p.href)).toEqual([expect.stringContaining('person=c&mention=x'),expect.stringContaining('topic=old&mention=y')])
  const files=peopleIndex([thinker],[author],[person('c'),person('unrelated','Someone Else')])
  const graph=buildGraphModel([],[thinker],[],[],new Map(),[doc],[author],undefined,files)
  expect(graph.adjacent.get('topic:writer')).toEqual(new Set(['book:'+author.id,'writing:d']))
  expect(graph.edges.find(e=>e.label==='contact mention')?.writingHref).toContain('person=c&mention=x')
  expect(graph.edges.find(e=>e.label==='thinker mention')?.writingHref).toContain('topic=old&mention=y')
  expect(graph.byKey.has('crm:unrelated')).toBe(false)
  expect(graph2dHref('book:'+author.id)).toBe('#/graph?book='+author.id)
  const standalone=buildGraphModel([],[],[],[],new Map(),[],[author])
  expect(standalone.byKey.get('topic:'+authorKey(thinker.name))?.profileKey).toBe(authorKey(thinker.name))
  expect(buildGraphModel([],[],[],[],new Map(),[],[{...author,archivedAt:1}]).nodes).toHaveLength(0)
})

it('applies manual overrides and filters, while unknown dates and CRM membership do not imply living',()=>{
  const topics:ReadingTopic[]=[{...thinker,profile:{role:'Philosopher',life:'Living',era:'Contemporary'}},
    {id:'t',name:'Plato',thinker:true,createdAt:1,publicDescription:'4th-century BCE Greek philosopher'}, {id:'justice',name:'Justice',createdAt:1}]
  const index=peopleIndex(topics,[author],[person('a'),person('b','Living Example')])
  const {files}=directory(index,resolveTopics([],topics),buildGraphModel([],topics,[],[]))
  expect(filterFiles(files,'philosophers','','','','era').map(p=>p.name)).toEqual(['Plato',thinker.name])
  expect(filterFiles(files,'all','','','Living','name').map(p=>p.name)).toEqual([thinker.name])
  expect(filterFiles(files,'authors','sample','','','name')).toHaveLength(1)
  expect(filterFiles(files,'concepts','','','','name')[0].name).toBe('Justice')
  expect(biography('Scholar (born 1958)').life).toBe('Unknown')
  expect(biography('Philosopher (1905–1997)')).toMatchObject({life:'Deceased',era:'Modern'})
})

it('keeps explicit IDs through reading validation, profile notes and alias consolidation',()=>{
  const notes = [{id:'n',body:'Ada',mentions:[{name:'Ada',start:0,end:3,crmId:'a'}]}]
  const snapshot=decodeReading({...emptyReading(),topics:[thinker,{...thinker,id:'alternate',createdAt:8,profile:{crmId:'c',role:'Teacher'},profileNotes:notes}]})
  expect(consolidateThinkers(snapshot)).toBe(1)
  expect(decodeReading(snapshot).topics[0]).toMatchObject({profile:{crmId:'c',role:'Teacher'},profileNotes:notes})
  snapshot.topics.push({...thinker,id:'other',profile:{crmId:'other'}})
  expect(consolidateThinkers(snapshot)).toBe(0)
})

it('ranks repeated writing references above a portrait and CRM overlap, even in a single document',()=>{
  const topics:ReadingTopic[]=[{id:'a',name:'Ada Person',thinker:true,createdAt:1,portrait:'photo'}, {id:'b',name:'Zoe Thinker',thinker:true,createdAt:1}]
  const index=peopleIndex(topics,[],[person('c','Ada Person')])
  const doc:WritingDocument={id:'d',title:'Notes',archivedAt:null,subtitle:'',byline:'',format:'note',appearance:defaultWritingAppearance(),createdAt:1,updatedAt:1,content:{type:'doc',content:[{type:'paragraph',content:
    ['a','b','b'].map(topicId=>({type:'writingTopicLink',attrs:{topicId,thinker:true}}))
  }]}}
  const {files}=directory(index,[],buildGraphModel([],topics,[],[],new Map(),[doc],[],undefined,index,true))
  expect(filterFiles(files,'authors','','','','featured').map(f=>[f.name,f.references,f.count])).toEqual([['Zoe Thinker',2,1],['Ada Person',1,1]])
  expect(filterFiles(files,'linked','','','','featured').map(f=>f.name)).toEqual(['Ada Person'])
})

it('separates contact-only people and authors, showing only the intersection in Both',()=>{
  const topics:ReadingTopic[]=[thinker,{id:'dewey',name:'John Dewey',thinker:true,createdAt:1}]
  const index=peopleIndex(topics,[author],[{...person('a'),tags:['Seminar']},person('b','Maya Example')])
  const {files,lookup}=directory(index,[],buildGraphModel([],topics,[],[]),[{key:'topic:old',tags:['Buddhist studies']}])
  expect(filterFiles(files,'people','','','','name').map(f=>f.key)).toEqual(['crm:b','topic:writer'])
  expect(filterFiles(files,'authors','','','','name').map(f=>f.key)).toEqual(['topic:dewey','topic:writer'])
  expect(filterFiles(files,'linked','','','','name').map(f=>f.key)).toEqual(['topic:writer'])
  expect(filterFiles(files,'authors','buddhist','','','name','seminar')).toEqual([lookup.get('crm:a')])
  expect(lookup.get('topic:writer')?.localTags).toEqual(['Buddhist studies'])
})

it('retains tags across validation, an author notebook upgrade, and removal through its new key',()=>{
  const snapshot=emptyReading()
  const key=authorKey(thinker.name)
  changeTags(snapshot,key,[],['  School   of thought ','#ETHICS','ethics',''])
  expect(snapshot.topics).toEqual([])
  const saved=decodeReading(snapshot)
  saved.topics.push(thinker)
  const index=peopleIndex(saved.topics,[author],[])
  const {files}=directory(index,[],buildGraphModel([],saved.topics,[],[]),saved.profileTags)
  expect(files[0].tags).toEqual(['School of thought','ETHICS'])
  changeTags(saved,files[0].key,files[0].tagKeys,['History'],'Ethics')
  expect(decodeReading(saved).profileTags).toEqual([{key,tags:['School of thought']},{key:'topic:writer',tags:['History']}])
  expect(()=>changeTags(saved,key,[],['x'.repeat(49)])).toThrow('48')
})

it('bundles attributed portraits and preserves private namesakes, custom photos and declined lookups',()=>{
  for (const {names,asset,license,credit} of portraitCollection) {
    expect(license && credit).toBeTruthy()
    expect(existsSync('public/portraits/'+asset)).toBe(true)
    for(const name of names)expect(thinkerPortrait(name)?.image).toBe('/portraits/'+asset)
  }
  expect(thinkerPortrait('John Dewey','Q100')).toBeUndefined()
  const topics:ReadingTopic[]=[{id:'1',name:'John Dewey',thinker:true,createdAt:1,skipPortraitLookup:true},
    {id:'2',name:'Homer',thinker:true,createdAt:1,portrait:'user image'}]
  const {lookup}=directory(peopleIndex(topics,[],[person('c','John Locke')]),[],buildGraphModel([],topics,[],[]))
  expect(lookup.get('crm:c')?.image).toBeUndefined()
  expect(lookup.get('topic:1')?.image).toBeUndefined()
  expect(lookup.get('topic:2')?.image).toBe('user image')
})

it('offers a separate @@ profile beside partial CRM matches and reuses the saved profile', () => {
  const contacts = [person('c', 'Shivane Pratap')]
  const index = buildNameIndex([], [], contacts)
  expect(nameChoices(index, ' Shiva ', true)).toMatchObject([
    { id: 'c' }, { create: true, fullName: 'Shiva' },
  ])
  expect(nameChoices(index, 'Shiva', false)).toEqual([expect.objectContaining({ id: 'c' })])
  expect(nameChoices(index, '', true).some(choice => choice.create)).toBe(false)
  const saved = buildNameIndex([{ id: 'god', name: 'Shiva', thinker: true, createdAt: 1 }], [], contacts)
  const choices = nameChoices(saved, 'shiva', true)
  expect(choices[0].file?.topic?.id).toBe('god')
  expect(choices[0].file?.contact).toBeUndefined()
  expect(choices.some(choice => choice.create)).toBe(false)
})
