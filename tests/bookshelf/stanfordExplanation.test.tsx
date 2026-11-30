// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { DeskAction } from '../../src/bookshelf/DeskActions.tsx'
import type { ShelfBook } from '../../src/bookshelf/types.ts'
import { createWritingDocument } from '../../src/writing/store.ts'

vi.mock('../../src/writing/store.ts', () => ({
  newWritingDraft: (input: unknown) => input,
  createWritingDocument: vi.fn().mockResolvedValue({})
}))

it('includes a matched Stanford excerpt in the explanation and retains its citation in the saved note', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const excerpt = 'A synthetic excerpt about agency.'
  const host = document.createElement('div'), root = createRoot(host)
  document.body.append(host)
  let prompt = ''
  vi.stubGlobal('fetch',vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/stanford-entry')) return Response.json({title:'Free Will',authors:['Fixture Author'],introduction:excerpt})
    prompt = JSON.parse(String(init.body)).messages[0].content
    return new Response('{"t":"text","d":"A synthetic explanation."}\n{"t":"done"}')
  }))
  try {
    await act(async () => root.render(<DeskAction kind="ai" text="free will" sentence="" book={{id:'book',title:'Fixture'} as ShelfBook} chapter="" close={()=>{}}/>))
    expect(prompt).toContain(excerpt)
    expect(host.querySelector('aside blockquote')?.textContent).toBe(excerpt)
    await act(async () => Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Keep as AI note')!.click())
    expect(JSON.stringify(vi.mocked(createWritingDocument).mock.calls[0])).toContain('https://plato.stanford.edu/entries/freewill/')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
