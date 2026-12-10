// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { bookNoteKey, canResumeBookNote, clearBookNote, pendingBookNotes, rememberBookNote, rememberUnreadableBookNote } from '../../src/bookshelf/bookDraftRecovery.ts'
import { newWritingDraft } from '../../src/writing/store.ts'
import { validateWritingContent } from '../../src/writing/model.ts'

afterEach(() => localStorage.clear())

it('resumes newer typing after the previous request committed, with the title, chapter and formatted profile mention', () => {
  const saved = newWritingDraft({ title: 'Persepolis', bookEditionId: 'alexander' })
  const sent = { ...saved, title: 'An earlier save' }
  const content = validateWritingContent({ type:'doc', content:[{ type:'paragraph', content:[
    { type:'writingTopicLink', attrs:{ topicId:'zarathustra', label:'Zarathustra', thinker:true }, marks:[{ type:'bold' }] },
    { type:'text', text:' is mentioned in this chapter.' }
  ] }] })
  const draft = { ...sent, title: 'New title', chapter: 'Persepolis', content }
  const key = bookNoteKey('alexander')
  rememberBookNote(key, draft, saved, sent)
  clearBookNote(key, sent)
  const backend = { ...sent, updatedAt: saved.updatedAt + 1 }
  const [entry] = pendingBookNotes('alexander', [backend])
  expect(entry.journal?.draft).toEqual(draft)
  expect(canResumeBookNote(entry, backend, 'alexander')).toBe(true)
  expect(pendingBookNotes('another-book', [])).toEqual([])
  expect(pendingBookNotes('alexander', [draft])).toEqual([])
})

it('keeps concurrent revisions and older plain recovery separate from automatic restoration', () => {
  const saved = newWritingDraft({ title: 'Saved', bookEditionId: 'alexander' })
  const draft = { ...saved, title: 'Recovered' }
  rememberBookNote(bookNoteKey('alexander'), draft, saved, null)
  rememberUnreadableBookNote('alexander', { id: saved.id, title: 'Legacy', chapter: '', content: saved.content })
  const remote = { ...saved, title: 'From another window', updatedAt: saved.updatedAt + 1 }
  const [entry, legacy] = pendingBookNotes('alexander', [remote])
  expect(canResumeBookNote(entry, saved, 'alexander')).toBe(true)
  expect(canResumeBookNote(entry, remote, 'alexander')).toBe(false)
  expect(canResumeBookNote(legacy, saved, 'alexander')).toBe(false)
})

it('reopens an unsaved new note under the same ID unless it was already archived', () => {
  const draft = newWritingDraft({ title: 'New notebook entry', bookEditionId: 'alexander' })
  rememberBookNote(bookNoteKey('alexander'), draft, null, null)
  const [entry] = pendingBookNotes('alexander', [])
  expect(canResumeBookNote(entry, undefined, 'alexander')).toBe(true)
  expect(canResumeBookNote(entry, { ...draft, archivedAt: Date.now() }, 'alexander')).toBe(false)
})
