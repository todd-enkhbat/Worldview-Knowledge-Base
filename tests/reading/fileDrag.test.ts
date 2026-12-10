import { beforeEach, afterEach, expect, it } from 'vitest'
import { createMemoryStore } from '../../src/data/memoryStore.ts'
import { closeRepo, completeFirstRun, initRepo } from '../../src/data/repo.ts'
import { initializeKnowledge, resetKnowledge } from '../../src/knowledge/index.ts'
import { createWritingDocument, initializeWriting, resetWriting } from '../../src/writing/store.ts'
import { createFolder, initializeReading, resetReading, useReading, arrangeLibraryFiles } from '../../src/reading/store.ts'
import { dropLibraryFile, LIBRARY_DRAG } from '../../src/reading/fileDrag.ts'
beforeEach(async () => { resetReading(); resetWriting(); resetKnowledge(); await initRepo({ store: createMemoryStore() }); await completeFirstRun({ T0: 0, start: 'empty' }); await initializeKnowledge(); await initializeWriting(); await initializeReading() })
afterEach(async () => { resetReading(); resetWriting(); resetKnowledge(); await closeRepo() })
const transfer = (kind: 'file' | 'folder', id: string) => ({ getData: (type: string) => type === LIBRARY_DRAG ? JSON.stringify({ kind, id }) : '' }) as DataTransfer
it('moves a file into and out of folders, reorders siblings, and rejects stale arrangements atomically', async () => {
  const folder = await createFolder('Ideas'), a = await createWritingDocument(), b = await createWritingDocument()
  const aid = 'writing:' + a.id, bid = 'writing:' + b.id
  await dropLibraryFile(transfer('file', aid), folder.id)
  await dropLibraryFile(transfer('file', bid), folder.id, aid, [aid])
  const items = () => useReading.getState().items
  expect(items().find(item => item.sourceId === bid)).toMatchObject({ folderId: folder.id, order: 0 })
  expect(items().find(item => item.sourceId === aid)?.order).toBe(1)
  await dropLibraryFile(transfer('file', aid), null)
  expect(items().find(item => item.sourceId === aid)?.folderId).toBeNull()
  const revision = useReading.getState().revision
  await expect(arrangeLibraryFiles(bid, folder.id, [aid, bid])).rejects.toThrow('moved elsewhere')
  expect(useReading.getState().revision).toBe(revision)
})
it('moves folders and refuses a cycle without altering the hierarchy', async () => {
  const parent = await createFolder('Parent'), child = await createFolder('Child', parent.id)
  await expect(dropLibraryFile(transfer('folder', parent.id), child.id)).rejects.toThrow('descendants')
  expect(useReading.getState().folders.find(folder => folder.id === parent.id)?.parentId).toBeNull()
  await dropLibraryFile(transfer('folder', child.id), null)
  expect(useReading.getState().folders.find(folder => folder.id === child.id)?.parentId).toBeNull()
})
