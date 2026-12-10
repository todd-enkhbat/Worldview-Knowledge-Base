import { validateWritingContent, validateWritingDocument, writingPublicationValue } from '../writing/model.ts'
import type { WritingDocument, WritingNode } from '../writing/types.ts'
import { useAuth } from '../data/auth.ts'

type BookNote = { id: string; title: string; chapter: string; content: WritingNode }
type Journal = { draft: WritingDocument; baseline: number | null; inFlight: WritingDocument | null; writtenAt: number }
type PendingBookNote = { key: string; note: BookNote; journal?: Journal }

const prefix = (bookId: string) => 'book-note-recovery:' + encodeURIComponent(useAuth.getState().user?.id ?? 'local') + ':' + bookId + ':'
export const bookNoteKey = (bookId: string) => prefix(bookId) + crypto.randomUUID()
const fields = (doc: WritingDocument) => JSON.stringify(writingPublicationValue(doc))
function matches(note: BookNote, saved: WritingDocument) {
  return note.id === saved.id && note.title === saved.title && note.chapter === (saved.chapter ?? '') && JSON.stringify(note.content) === JSON.stringify(saved.content)
}
export function rememberBookNote(key: string, draft: WritingDocument, baseline: WritingDocument | null, inFlight: WritingDocument | null) {
  localStorage.setItem(key, JSON.stringify({ draft, baseline: baseline?.updatedAt ?? null, inFlight, writtenAt: Date.now() } satisfies Journal))
}
export function rememberUnreadableBookNote(bookId: string, note: BookNote) {
  localStorage.setItem(prefix(bookId) + 'text:' + note.id, JSON.stringify(note))
}
export function pendingBookNotes(bookId: string, docs: WritingDocument[]) {
  const entries: PendingBookNote[] = []
  try {
    for (const key of Object.keys(localStorage).filter(key => key.startsWith(prefix(bookId)))) {
      try {
        const record = JSON.parse(localStorage.getItem(key) ?? 'null')
        if (!record) continue
        if (record.draft) {
          const draft = validateWritingDocument(record.draft)
          if (draft.bookEditionId !== bookId) continue
          const note = { id: draft.id, title: draft.title, chapter: draft.chapter ?? '', content: draft.content }
          const saved = docs.find(doc => doc.id === draft.id && doc.bookEditionId === bookId && !doc.archivedAt)
          if (saved && fields(saved) === fields(draft)) { localStorage.removeItem(key); continue }
          entries.push({ key, note, journal: { draft, baseline: record.baseline, writtenAt: record.writtenAt,
            inFlight: record.inFlight ? validateWritingDocument(record.inFlight) : null } })
        } else if (typeof record.id === 'string' && typeof record.title === 'string' && typeof record.chapter === 'string') {
          validateWritingContent(record.content)
          if (docs.some(doc => matches(record, doc))) { localStorage.removeItem(key); continue }
          entries.push({ key, note: record })
        }
      } catch { /* Leave unreadable records intact. */ }
    }
  } catch { /* Workspace saves still work when browser storage is unavailable. */ }
  return entries.sort((a, b) => (b.journal?.writtenAt ?? 0) - (a.journal?.writtenAt ?? 0))
}
export function canResumeBookNote(entry: PendingBookNote, saved: WritingDocument | undefined, bookId: string) {
  const journal = entry.journal
  if (!journal) return false
  if (!saved) return journal.baseline === null
  if (saved.archivedAt || saved.bookEditionId !== bookId) return false
  return saved.updatedAt === journal.baseline || !!journal.inFlight && fields(saved) === fields(journal.inFlight)
}
export function clearBookNote(key: string, saved: WritingDocument) {
  try {
    const record = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (record?.draft?.id === saved.id && fields(record.draft) === fields(saved)) localStorage.removeItem(key)
  } catch { /* Primary save has succeeded. */ }
}
