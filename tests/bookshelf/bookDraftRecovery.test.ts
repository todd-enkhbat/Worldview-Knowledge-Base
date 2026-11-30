// @vitest-environment jsdom
import {expect,it} from 'vitest'
import {pendingBookNotes,rememberBookNote,clearBookNote} from '../../src/bookshelf/bookDraftRecovery.ts'
import {newWritingDraft} from '../../src/writing/store.ts'
import {validateWritingContent} from '../../src/writing/model.ts'

it('retains newer typing when a previous save finishes, including a formatted profile mention', () => {
  const saved=newWritingDraft({title:'Persepolis',bookEditionId:'alexander'})
  const content=validateWritingContent({type:'doc',content:[{type:'paragraph',content:[
    {type:'writingTopicLink',attrs:{topicId:'zarathustra',label:'Zarathustra',thinker:true},marks:[{type:'bold'}]},
    {type:'text',text:' is mentioned in this chapter.'}
  ]}]})
  rememberBookNote('alexander','window-a',{id:saved.id,title:saved.title,chapter:'Persepolis',content})
  clearBookNote('alexander','window-a',saved)
  expect(pendingBookNotes('alexander')[0].note.content).toEqual(content)
  expect(pendingBookNotes('another-book')).toEqual([])
  clearBookNote('alexander','window-a',{...saved,content})
  expect(pendingBookNotes('alexander')).toEqual([])
})
