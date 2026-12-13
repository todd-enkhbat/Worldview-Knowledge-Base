// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import CaptureInbox from '../../src/capture/CaptureInbox.tsx'
import { INBOX_KEY, type Capture } from '../../src/capture/inbox.ts'

let changed: (event: { type: 'kv'; keys: string[] }) => void
vi.mock('../../src/data/repo.ts', () => ({
  useRepoStatus: () => true,
  subscribeRepo: (listener: typeof changed) => {
    changed = listener
    return () => {}
  },
}))

let host: HTMLDivElement
let root: Root
let item: Capture
let actions: Record<string, unknown>[]
const button = (label: string) => {
  const buttons = [...host.querySelectorAll('button')]
  const match = buttons.find((b) => (b.getAttribute('aria-label') ?? b.textContent).trim() === label)
  if (!match) throw Error('Button missing · ' + label)
  return match
}
const click = async (label: string) => act(async () => button(label).click())
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  actions = []
  const text = 'Friday seminar\n' + 'Background for the next session. '.repeat(30) + 'End of original'
  item = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    mobile: false,
    revision: 3,
    status: 'review',
    files: [],
    text,
    raw: text,
    context: '',
    urls: [],
    dates: [],
    submission: {
      agent: 'private-drive-test',
      requestId: 'example',
      kind: 'capture',
      fingerprint: 'test',
      missingOriginal: false,
    },
    fields: {
      title: 'Friday seminar',
      body: text,
      topics: ['Logic, language'],
      summary: '',
      selected: ['person'],
      remember: ['person'],
    },
    suggestions: [
      { id: 'person', kind: 'person', target: 'abc', mention: 'ren', name: 'Ren Park', reason: 'Full name', group: '' },
      { id: 'task', kind: 'task', target: '', mention: '', name: 'Follow up', reason: 'Possible next step', group: '' },
    ],
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') {
        const body = JSON.parse(String(init.body))
        actions.push(body)
        if (body.action === 'approve') item = { ...item, status: 'filed', sourceId: 'saved-note' }
      }
      return Response.json({ entries: [item], preferences: [], shared: [], revision: 1 })
    }),
  )
  await act(async () => root.render(<CaptureInbox />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('files the entire ChatGPT draft directly from a short preview with one explicit decision', async () => {
  expect(host.textContent).toContain('ChatGPT')
  expect(host.textContent).not.toContain('End of original')
  expect(host.querySelector('textarea')).toBeNull()
  expect(actions).toEqual([])
  await click('Approve & save')
  expect(actions).toEqual([expect.objectContaining({ action: 'approve', revision: 3, fields: item.fields })])
  expect(host.querySelector('.ci-receipt a')?.getAttribute('href')).toBe('#/library?source=saved-note')
  expect(host.querySelector('.ci-review')).toBeNull()
})

it('drops both the link and its remembered choice without accepting other suggestions', async () => {
  await click('Read full note')
  expect(host.textContent).toContain('End of original')
  await click('Unlink Ren Park')
  await click('Approve & save')
  expect(actions[0].fields).toEqual({ ...item.fields, selected: [], remember: [] })
})

it('retains unsaved decisions and blocks stale approvals when the draft changes remotely', async () => {
  await click('Unlink Ren Park')
  item = { ...item, revision: 4, fields: { ...item.fields, title: 'Revised seminar' } }
  await act(async () => changed({ type: 'kv', keys: [INBOX_KEY] }))
  expect(button('Approve & save').disabled).toBe(true)
  expect(actions).toEqual([])
  await click('Load latest')
  expect(host.textContent).toContain('Revised seminar')
  await click('Approve & save')
  expect(actions[0].revision).toBe(4)
})
