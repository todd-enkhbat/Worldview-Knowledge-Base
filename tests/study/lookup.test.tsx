// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { Lookup } from '../../src/study/StudyDesk.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('shows the requested word and only saves the current result when requests finish out of order', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const pending = new Map<string, (value: Response) => void>()
  const saved: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const { term } = JSON.parse(String(init.body))
    if (url.endsWith('/lookup')) return new Promise<Response>(resolve => pending.set(term, resolve))
    if (!url.endsWith('/encounter')) throw new Error('Unexpected request')
    saved.push(term)
    return Response.json({ id: 'encounter' })
  }))
  try {
    await act(async () => root.render(<Lookup initial="first" />))
    expect(host.querySelector('[role="status"]')?.textContent).toContain('first')
    const input = host.querySelector('input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'virtù')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => host.querySelector('form')!.requestSubmit())
    expect(host.querySelector('[role="status"]')?.textContent).toContain('virtù')
    for (const term of ['virtù', 'first']) {
      await act(async () => pending.get(term)!(Response.json([{ language: 'en', name: 'English', senses: [{ pos: 'noun', meaning: term }], source: 'Test dictionary' }])))
    }
    expect(host.querySelector('h3')?.textContent).toBe('virtù')
    expect(saved).toEqual(['virtù'])
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
