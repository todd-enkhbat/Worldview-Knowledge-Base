import { resetWriting, useWriting, plainTextFromWriting } from '../../src/writing/store.ts'
import { writingForCapturedNote } from '../../src/writing/capture.ts'
// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useApp, useWorld } from '../../src/app/store.ts'
import { createMemoryStore } from '../../src/data/memoryStore.ts'
import { closeRepo, completeFirstRun, getStore, initRepo } from '../../src/data/repo.ts'
import { loadChat, resetChat, stage, useChat } from '../../src/ai/chat/session.ts'
import { Chat } from '../../src/hud/Chat.tsx'
import { AiConnection } from '../../src/capture/AiConnection.tsx'
import { restoreWorkspaceContext, useWorkspace, validateWorkspaceContext } from '../../src/workspace/state.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let backing: ReturnType<typeof createMemoryStore>
let root: Root | null = null, host: HTMLDivElement | null = null
beforeEach(async () => {
  resetWriting(); localStorage.clear(); restoreWorkspaceContext('capture-test')
  backing = createMemoryStore()
  await initRepo({ store: backing })
  await completeFirstRun({ T0: Date.UTC(1990, 0, 1), start: 'empty' })
  resetChat(); await loadChat()
  useApp.setState((s) => ({ panels: { ...s.panels, chat: true } }))
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  host?.remove(); root = null; host = null
  resetWriting(); await closeRepo(); vi.unstubAllGlobals()
  vi.useRealTimers(); vi.restoreAllMocks()
})
const button = (text: string) => [...host!.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === text)!
async function type(text: string) {
  const textarea = host!.querySelector('textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, text)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  return textarea
}

it('shows local capture, preserves old conversations and saves words with their exact original without a cloud request', async () => {
  const fetcher = vi.fn(async (_url: string) => new Response(JSON.stringify({ provider: null, model: null, configured: false })))
  vi.stubGlobal('fetch', fetcher)
  useChat.setState({ history: [{ role: 'assistant', content: 'A previous saved answer.' }] })
  const original = new TextEncoder().encode('Exact original bytes: copper orchard')
  const file = new File([original], 'field-notes.txt', { type: 'text/plain' })
  Object.defineProperty(file, 'arrayBuffer', { value: async () => original.buffer.slice(0) })
  stage([{ name: file.name, kind: 'text', bytes: file.size, blocks: [], file }])
  await act(async () => root!.render(<Chat embedded />))
  expect(host!.querySelector('h2')?.textContent).toBe('Quick capture')
  expect(host!.textContent).toContain('A previous saved answer.')
  expect(host!.querySelector('[aria-label="Send to AI"]')).toBeNull()
  expect(host!.textContent).not.toContain('Find connections')
  expect(host!.textContent).not.toContain('Meet your agents')
  expect(host!.querySelector('a[href="#/sources?connection=cloud"]')?.textContent).toBe('Cloud AI off')
  const textarea = await type('Keep the copper orchard decision.\nLaunch on December 12.')
  const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  await act(async () => textarea.dispatchEvent(enter))
  expect(enter.defaultPrevented).toBe(false)
  expect(useWorld.getState().nodes.size).toBe(0)
  await act(async () => button('Save thought').click())
  const record = [...useWorld.getState().nodes.values()][0]
  expect(record.contentMd).toContain('Launch on December 12.')
  expect(record.attachments[0].name).toBe(file.name)
  expect(Array.from(new Uint8Array(await (await getStore().getBlob(record.attachments[0].blobId))!.arrayBuffer()))).toEqual(Array.from(original))
  expect(host!.querySelector('textarea')!.value).toBe('')
  expect(host!.textContent).toContain('Added to your world')
  expect(fetcher.mock.calls.every((call) => String(call[0]) === '/api/ai/status')).toBe(true)
})

it('names the failed original and retries two clicks against the same captured note', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ configured: false }))
  const store = getStore(), put = store.putBlob.bind(store)
  const write = vi.spyOn(store, 'putBlob').mockImplementationOnce(put).mockRejectedValueOnce(new Error('Disk full')).mockImplementation(put)
  for (const name of ['one.txt', 'two.txt', 'three.txt']) {
    const bytes = new TextEncoder().encode(name)
    const file = new File([bytes], name)
    Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer })
    stage([{ name, file, bytes: file.size, kind: 'text', blocks: [] }])
  }
  await act(async () => root!.render(<Chat embedded />))
  await type('Keep the originals')
  await act(async () => button('Save thought').click())
  const retry = host!.querySelector<HTMLButtonElement>('[aria-label="Retry attaching two.txt"]')!
  expect(retry.parentElement?.textContent).toContain('Disk full')
  const [record] = useWorld.getState().nodes.values()
  await act(async () => { retry.click(); retry.click() })
  expect(write).toHaveBeenCalledTimes(4)
  expect((await store.getNode(record.id))!.attachments.map(a => a.name)).toEqual(['one.txt', 'three.txt', 'two.txt'])
  expect(useWorld.getState().nodes.size).toBe(1)
  expect(host!.querySelector('[aria-label="Retry attaching two.txt"]')).toBeNull()
})

it.each(['thought', 'files'])('retries only the failed original on its own saved %s record after reopening', async mode => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')))
  const files = ['first.txt', 'middle.txt', 'last.txt'].map((name, index) => {
    const bytes = Uint8Array.of(65 + index, 0, 255)
    const file = new File([bytes], name, { type: 'text/plain' })
    Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer.slice(0) })
    return file
  })
  const store = backing, write = store.putBlob.bind(store)
  let attempts = 0
  vi.spyOn(store, 'putBlob').mockImplementation(async input => {
    if (input.data === files[1] && ++attempts <= 2) throw Error('Disk busy')
    await write(input)
  })
  stage(files.map(file => ({ name: file.name, kind: 'text', bytes: file.size, blocks: [], file })))
  await act(async () => root!.render(<Chat embedded />))
  if (mode === 'thought') await type('Field observations')
  await act(async () => button(mode === 'thought' ? 'Save thought' : 'Save files to world').click())
  const [receipt] = useChat.getState().attachmentRetries
  expect(receipt.name).toBe('middle.txt')
  expect(host!.querySelector('[role="alert"]')?.textContent).toContain('middle.txt')
  expect(useChat.getState().staged).toHaveLength(0)
  const before = await store.listNodes()
  expect(before).toHaveLength(mode === 'thought' ? 1 : 3)
  await act(async () => { root!.render(null); await closeRepo(); await initRepo({ store: backing }); await loadChat() })
  await act(async () => root!.render(<Chat embedded />))
  await type('A different draft')
  await act(async () => button('Retry attachment').click())
  expect(useChat.getState().attachmentRetries).toHaveLength(1)
  const retry = button('Retry attachment')
  await act(async () => { retry.click(); retry.click() })
  expect(attempts).toBe(3)
  expect(useChat.getState().attachmentRetries).toHaveLength(0)
  expect(host!.querySelector('textarea')!.value).toBe('A different draft')
  const after = await store.listNodes()
  expect(after.map(n => n.id).sort()).toEqual(before.map(n => n.id).sort())
  expect(after.flatMap(n => n.attachments.map(a => a.name)).sort()).toEqual(files.map(f => f.name).sort())
  const original = after.find(n => n.id === receipt.nodeId)!.attachments.find(a => a.name === receipt.name)!
  expect(Array.from(new Uint8Array(await (await store.getBlob(original.blobId))!.arrayBuffer()))).toEqual([66, 0, 255])
})

it('recognizes a committed original when its acknowledgement and first readback are lost', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')))
  const file = new File(['original bytes'], 'field.txt', { type: 'text/plain' })
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode('original bytes').buffer })
  const put = backing.putNode.bind(backing)
  vi.spyOn(backing, 'putNode').mockImplementationOnce(async node => {
    await put(node)
    vi.spyOn(backing, 'getNode').mockRejectedValueOnce(Error('Connection interrupted'))
    throw Error('Receipt lost')
  })
  stage([{ name: file.name, kind: 'text', bytes: file.size, blocks: [], file }])
  await act(async () => root!.render(<Chat embedded />))
  await type('Field report')
  await act(async () => button('Save thought').click())
  const [failed] = useChat.getState().attachmentRetries
  const blobWrites = vi.spyOn(backing, 'putBlob')
  await act(async () => button('Retry attachment').click())
  expect(blobWrites).not.toHaveBeenCalled()
  expect((await backing.getNode(failed.nodeId))?.attachments.map(a => a.id)).toEqual([failed.id])
  expect(await (await backing.getBlob(failed.id))!.text()).toBe('original bytes')
  expect(useWorld.getState().nodes.get(failed.nodeId)?.attachments).toHaveLength(1)
})

it('saves by Cmd/Ctrl+Enter when local status cannot be reached, without exposing a paid send action', async () => {
  const fetcher = vi.fn(async (_url: string) => { throw new Error('Local status unavailable') }); vi.stubGlobal('fetch', fetcher)
  await act(async () => root!.render(<Chat embedded />))
  const textarea = await type('A thought captured while offline.')
  await act(async () => textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })))
  expect([...useWorld.getState().nodes.values()][0].contentMd).toContain('A thought captured while offline.')
  expect(host!.querySelector('[aria-label="Send to AI"]')).toBeNull()
  expect(fetcher.mock.calls.every((call) => String(call[0]) === '/api/ai/status')).toBe(true)
})

it('keeps optional cloud setup behind disclosure and never probes a provider while disabled', async () => {
  const fetcher = vi.fn(async (_url: string) => new Response(JSON.stringify({ provider: null, model: null, configured: false })))
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root!.render(<AiConnection />))
  expect(host!.textContent).toContain('Cloud AI is off.')
  expect(host!.querySelector('details')?.open).toBe(false)
  expect(host!.querySelector('input')).toBeNull()
  expect(button('Check key and model access')).toBeUndefined()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('retains an unsaved multiline draft across closing, reopening and investigation navigation', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ provider: null, model: null, configured: false }))))
  await act(async () => root!.render(<Chat embedded />))
  const draft = 'An unfinished copper orchard thought.\nKeep the second line too.'
  await type(draft)
  await act(async () => {
    useWorkspace.setState({ lastSection: 'library', selectedSourceId: 'retained-source', sourceIds: ['retained-source'] })
    host!.querySelector<HTMLButtonElement>('[aria-label="Close capture panel"]')!.click()
    root!.render(null)
  })
  expect(useWorkspace.getState().quickCaptureDraft).toBe(draft)
  await act(async () => {
    useWorkspace.setState({ lastSection: 'search', query: 'copper orchard' })
    useApp.getState().togglePanel('chat', true)
    root!.render(<Chat embedded />)
  })
  expect(host!.querySelector('textarea')!.value).toBe(draft)
  expect(useWorkspace.getState()).toMatchObject({ selectedSourceId: 'retained-source', sourceIds: ['retained-source'], lastSection: 'search' })
  expect(useWorld.getState().nodes.size).toBe(0)
  expect(useChat.getState().history).toEqual([])
  await act(async () => restoreWorkspaceContext('capture-test'))
  expect(host!.querySelector('textarea')!.value).toBe(draft)
})

it('clears the displayed draft for another account or an explicit workspace reset', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ provider: null, model: null, configured: false }))))
  await act(async () => root!.render(<Chat embedded />))
  await type('The first account’s private unfinished note.')
  await act(async () => restoreWorkspaceContext('another-account'))
  expect(host!.querySelector('textarea')!.value).toBe('')
  await type('Another account’s note.')
  await act(async () => restoreWorkspaceContext('capture-test'))
  expect(host!.querySelector('textarea')!.value).toBe('The first account’s private unfinished note.')
  await act(async () => useWorkspace.setState(validateWorkspaceContext(null), true))
  expect(host!.querySelector('textarea')!.value).toBe('')
  await act(async () => restoreWorkspaceContext('capture-test'))
  expect(host!.querySelector('textarea')!.value).toBe('')
})

it.each(['title', 'Read note'] as const)('opens a saved capture in Library from its %s action and closes capture without requiring the world canvas', async (action) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ provider: null, model: null, configured: false }))))
  useApp.setState({ selectedId: null })
  location.hash = '#/today'
  await act(async () => root!.render(<Chat embedded />))
  await type('A receipt that opens a readable note.\nRetain this body.')
  await act(async () => button('Save thought').click())
  const record = [...useWorld.getState().nodes.values()][0]
  expect(record.contentMd).toContain('Retain this body.')
  expect(host!.querySelector('canvas')).toBeNull()
  const receiptAction = host!.querySelector<HTMLButtonElement>(action === 'title' ? '.chat-captured-title' : '.chat-captured-open')!
  expect(receiptAction.textContent).toContain(action === 'title' ? record.title : 'Read note')
  await act(async () => receiptAction.click())
  expect(location.hash).toBe(`#/library?record=${encodeURIComponent(record.id)}`)
  expect(useWorkspace.getState()).toMatchObject({ selectedRecordId: record.id, selectedPassageId: null })
  expect(useApp.getState().panels.chat).toBe(false)
  expect(useApp.getState().selectedId).toBeNull()
})

it('shows the saved calendar day correctly when the local time zone is west of UTC', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-23T12:00:00Z'))
  const format = Date.prototype.toLocaleDateString
  vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, _locales, options) {
    return format.call(this, 'en-US', { timeZone: 'America/New_York', ...options })
  })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ provider: null, model: null, configured: false }))))
  await act(async () => root!.render(<Chat embedded />))
  await type('A November 23 calendar memory.')
  await act(async () => button('Save thought').click())
  expect(new Date([...useWorld.getState().nodes.values()][0].temporalOrigin).toISOString()).toBe('2026-11-23T00:00:00.000Z')
  expect(host!.querySelector('.chat-captured-meta')?.textContent).toContain('Nov 23')
  expect(host!.querySelector('.chat-captured-meta')?.textContent).not.toContain('Nov 22')
})

it('opens a saved multiline capture in Writing, reuses its document and clears the quick draft only after saving', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ provider: null, model: null, configured: false }))))
  await act(async () => root!.render(<Chat embedded />))
  const words = 'An expandable idea\nWith an exact second line.'
  await type(words)
  await act(async () => button('Open full editor').click())
  for (let attempt = 0; attempt < 100 && !useWriting.getState().docs.length && !useChat.getState().error; attempt++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
  const record = [...useWorld.getState().nodes.values()][0]
  expect(record.contentMd).toContain(words)
  expect(useChat.getState().error).toBeNull()
  const doc = useWriting.getState().docs[0]
  expect(plainTextFromWriting(doc.content)).toContain(words)
  expect(location.hash).toBe('#/write?doc=' + encodeURIComponent(doc.id))
  expect(useWorkspace.getState().quickCaptureDraft).toBe('')
  const reopened = await writingForCapturedNote(record.id)
  expect(reopened.id).toBe(doc.id)
  expect(useWriting.getState().docs).toHaveLength(1)
})
it('creates a visible blank writing file immediately when expanding an empty capture', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ provider: null, model: null, configured: false }))))
  await act(async () => root!.render(<Chat embedded />))
  await act(async () => button('Open full editor').click())
  expect(useWriting.getState().docs).toHaveLength(1)
  expect(useWriting.getState().docs[0].title).toBe('Nameless file')
  expect(location.hash).toContain('#/write?doc=')
  expect(useWorld.getState().nodes.size).toBe(0)
})
