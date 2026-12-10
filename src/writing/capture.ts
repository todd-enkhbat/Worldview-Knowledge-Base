import { useWorld } from '../app/store.ts'
import { getStore, getWorldGeneration, isRepoReady } from '../data/repo.ts'
import { initializeKnowledge, syncKnowledgeNodes, useKnowledge } from '../knowledge/index.ts'
import { createWritingFromSource } from './store.ts'

/** A saved capture keeps its original and reuses one working document on every expansion. */
export async function writingForCapturedNote(id: string) {
  const store = getStore(), generation = getWorldGeneration()
  const current = () => isRepoReady() && getStore() === store && getWorldGeneration() === generation
  const note = useWorld.getState().nodes.get(id)
  if (!note || note.deletedAt) throw new Error('This note is no longer available.')
  await initializeKnowledge()
  if (!current()) throw new Error('The workspace changed. Reopen the note to continue.')
  await syncKnowledgeNodes([note])
  if (!current()) throw new Error('The workspace changed. Reopen the note to continue.')
  const source = useKnowledge.getState().sources.find(source => source.nodeId === id && !source.deleted && !source.excluded)
  if (!source) throw new Error('Your note is saved. Try opening the full editor again.')
  return createWritingFromSource(source.id)
}
