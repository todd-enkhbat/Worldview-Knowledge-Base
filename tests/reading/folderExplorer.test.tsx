// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../../src/data/memoryStore.ts'
import { initRepo, completeFirstRun, closeRepo } from '../../src/data/repo.ts'
import { initializeKnowledge, resetKnowledge } from '../../src/knowledge/index.ts'
import { createWritingDocument, initializeWriting, resetWriting } from '../../src/writing/store.ts'
import { createFolder, initializeReading, resetReading, useReading } from '../../src/reading/store.ts'
import { FolderExplorer } from '../../src/reading/FolderExplorer.tsx'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let host: HTMLDivElement, root: Root
beforeEach(async () => { resetKnowledge(); resetWriting(); resetReading(); await initRepo({ store: createMemoryStore() }); await completeFirstRun({ T0: 0, start: 'empty' }); await initializeKnowledge(); await initializeReading(); await initializeWriting(); host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(async () => { await act(async () => root.unmount()); host.remove(); resetReading(); resetWriting(); resetKnowledge(); await closeRepo() })
it('supports native file dragging into a folder and back to the library root', async () => {
  const folder = await createFolder('Ideas'), doc = await createWritingDocument({ title: 'Thought' }), key = 'writing:' + doc.id
  await act(async () => root.render(<FolderExplorer hash={'#/write?doc=' + doc.id} onNavigate={vi.fn()} />))
  const data = new Map<string, string>(), transfer = { types: [] as string[], setData(type: string, value: string) { data.set(type, value); this.types = [...data.keys()] }, getData: (type: string) => data.get(type) ?? '', effectAllowed: '', dropEffect: '' }
  const drag = async (target: Element, type: string) => { const event = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(event, 'dataTransfer', { value: transfer }); await act(async () => { target.dispatchEvent(event) }) }
  let row = host.querySelector('[role="treeitem"][title="Thought"]')!.closest('.hierarchy-tree-row')!
  expect(row.getAttribute('draggable')).toBe('true')
  await drag(row, 'dragstart')
  await drag(host.querySelector('[role="treeitem"][title="Ideas"]')!.closest('.hierarchy-tree-row')!, 'drop')
  expect(useReading.getState().items.find(item => item.sourceId === key)?.folderId).toBe(folder.id)
  row = host.querySelector('[role="treeitem"][title="Thought"]')!.closest('.hierarchy-tree-row')!
  await drag(row, 'dragstart')
  await drag(host.querySelector('.hierarchy-all-files')!, 'drop')
  expect(useReading.getState().items.find(item => item.sourceId === key)?.folderId).toBeNull()
})
