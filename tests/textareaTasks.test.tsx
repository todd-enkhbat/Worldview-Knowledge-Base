// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { installTextareaTasks } from '../src/textareaTasks.ts'

it('converts typed line markers and persists toggles through React changes', () => {
  installTextareaTasks(document)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  function Note() {
    const [text, setText] = useState('')
    return <textarea value={text} onChange={event => setText(event.target.value)} data-saved={text} />
  }
  act(() => root.render(<Note />))
  const field = host.querySelector('textarea')!
  function type(text: string, inputType = 'insertText') {
    act(() => {
      field.setRangeText(text, field.value.length, field.value.length, 'end')
      field.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType }))
    })
  }
  type('Notes []\n  [')
  type(']')
  expect(field.dataset.saved).toBe('Notes []\n  ☐ ')
  field.setSelectionRange(11, 11)
  act(() => { field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'Space', altKey: true })) })
  expect(field.dataset.saved).toBe('Notes []\n  ☑ ')
  act(() => { field.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })) })
  expect(field.dataset.saved).toBe('Notes []\n  ☐ ')
  type('\n[]', 'insertFromPaste')
  field.dataset.literal = ''
  type('\n[]')
  expect(field.dataset.saved).toMatch(/\n\[\]\n\[\]$/)
  act(() => root.unmount())
  host.remove()
})
