import {validateWritingContent} from '../writing/model.ts'
import type {WritingDocument,WritingNode} from '../writing/types.ts'
import {useAuth} from '../data/auth.ts'

export type PendingBookNote = {id:string; title:string; chapter:string; content:WritingNode}
const prefix = (bookId:string) => 'book-note-recovery:'+encodeURIComponent(useAuth.getState().user?.id ?? 'local')+':'+bookId+':'
export function rememberBookNote(bookId:string,session:string,note:PendingBookNote) {
  localStorage.setItem(prefix(bookId)+session,JSON.stringify(note))
}
export function pendingBookNotes(bookId:string) {
  const notes:{key:string;note:PendingBookNote}[]=[]
  const start=prefix(bookId)
  try {
    for (const key of Object.keys(localStorage).filter(key=>key.startsWith(start))) {
      const raw=localStorage.getItem(key)
      if (!raw) continue
      try {
        const note=JSON.parse(raw)
        if (typeof note.id==='string' && typeof note.title==='string' && typeof note.chapter==='string') {
          validateWritingContent(note.content)
          notes.push({key,note:note as PendingBookNote})
        }
      } catch { /* Leave an unreadable recovery record intact. */ }
    }
  } catch { /* The primary notebook still works with browser storage disabled. */ }
  return notes
}
export function clearBookNote(bookId:string,session:string,saved:WritingDocument) {
  try {
    const key=prefix(bookId)+session, raw=localStorage.getItem(key)
    if (!raw) return
    const note=JSON.parse(raw)
    if (note.id===saved.id && JSON.stringify(note.content)===JSON.stringify(saved.content)) localStorage.removeItem(key)
  } catch { /* Primary save has succeeded. */ }
}
