import { getStore, getWorldGeneration, isRepoReady } from '../data/repo.ts'
import { useWorld } from '../app/store.ts'
import { writingForCapturedNote } from '../writing/capture.ts'
import { createWritingDocument } from '../writing/store.ts'
import { getWorkspaceScope, useWorkspace } from './state.ts'

type DraftKey = 'draft' | 'quickCaptureDraft'

/** A failed editor launch can be retried even after closing the panel or restarting. */
export function savedDraftRecord(key: DraftKey, text: string) {
  const receipt = useWorkspace.getState().editorHandoffs[key]
  if (!receipt || receipt.text !== text) return null
  const note = useWorld.getState().nodes.get(receipt.id)
  return note && !note.deletedAt ? note.id : null
}

async function handoff(
  key: DraftKey,
  text: string,
  capture: () => Promise<string | null>,
  hasContent: boolean,
  reuse = true,
) {
  const store = getStore(), generation = getWorldGeneration(), scope = getWorkspaceScope()
  const current = () => isRepoReady() && getStore() === store && getWorldGeneration() === generation && getWorkspaceScope() === scope
  const id = (reuse && savedDraftRecord(key, text)) || (hasContent ? await capture() : null)
  if (!current() || (hasContent && !id)) return null
  if (id) useWorkspace.setState(s => ({ editorHandoffs: { ...s.editorHandoffs, [key]: { id, text } } }))
  const doc = id ? await writingForCapturedNote(id) : await createWritingDocument({ title: 'Nameless file', format: 'note' })
  if (!current()) return null
  finishCapturedDraft(key, text, id)
  return doc
}

// Closing and reopening the panel while the first write is unresolved can
// mount a second composer for the same draft. Both callers share that write.
const opening = new Map<DraftKey, {
  store: ReturnType<typeof getStore>; generation: number; scope: string; text: string
  task: ReturnType<typeof handoff>
}>()

export function openDraftInWriting(...args: Parameters<typeof handoff>): ReturnType<typeof handoff> {
  const [key, text] = args
  const store = getStore(), generation = getWorldGeneration(), scope = getWorkspaceScope()
  const previous = opening.get(key)
  if (previous?.store === store && previous.generation === generation && previous.scope === scope) {
    if (previous.text === text) return previous.task
    return Promise.reject(new Error('The previous draft is still opening. Your edits are here.'))
  }
  const task = handoff(...args).finally(() => {
    if (opening.get(key)?.task === task) opening.delete(key)
  })
  opening.set(key, { store, generation, scope, text, task })
  return task
}

export function finishCapturedDraft(key: DraftKey, text: string, id: string | null) {
  useWorkspace.setState(s => {
    const editorHandoffs = { ...s.editorHandoffs }
    if (s[key] === text || editorHandoffs[key]?.id === id) delete editorHandoffs[key]
    return { [key]: s[key] === text ? '' : s[key], editorHandoffs }
  })
}
