// @vitest-environment jsdom
import { Activity, StrictMode, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { linkSavedQuote } from '../../src/writing/quoteLink.ts'
import { writingAuthorshipMessages } from '../../src/writing/authorship.ts'
import { writingPassages, writingReferenceStructure } from '../../src/writing/concepts.ts'
import { selectWritingPassage } from '../../src/writing/passageNavigation.ts'
import type { Editor } from '@tiptap/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EmailClipboard } from '../../src/workspace/EmailClipboard.tsx'
import RichEditor, { type RichEditorProps } from '../../src/writing/RichEditor.tsx'
import { normalizedWritingJSON, sanitizeWritingPasteHTML } from '../../src/writing/extensions.ts'
import { validateWritingContent } from '../../src/writing/model.ts'
import type { WritingNode } from '../../src/writing/types.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root, host: HTMLDivElement, editor: Editor
let changed = vi.fn((_content: WritingNode) => {})
const doc = (text: string): WritingNode => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const initial = () => doc('Alpha beta gamma')
const byLabel = <T extends HTMLElement = HTMLButtonElement>(label: string) => {
  const element = host.querySelector<T>(`[aria-label="${label}"]`)
  if (!element) throw new Error(`Missing control: ${label}`)
  return element
}
function click(label: string) {
  const button = byLabel<HTMLButtonElement>(label)
  const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  act(() => { button.dispatchEvent(event); button.click() })
  return event
}
function select(label: string, value: string) {
  const control = byLabel<HTMLSelectElement>(label)
  act(() => { control.dispatchEvent(new Event('focusin', { bubbles: true })); control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })) })
}
async function until(check: () => boolean) {
  const deadline = Date.now() + 3000
  while (!check() && Date.now() < deadline) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  expect(check(), host.textContent ?? '').toBe(true)
}
async function render(props: Partial<RichEditorProps> = {}) {
  await act(async () => root.render(<RichEditor documentId="doc-a" content={initial()} onChange={changed} onReady={(value) => { editor = value }} {...props} />))
  await until(() => !!editor && !editor.isDestroyed && host.contains(editor.view.dom))
}
function range(from = 1, to = 6) { act(() => { editor.commands.setTextSelection({ from, to }) }) }

beforeEach(() => {
  changed = vi.fn((_content: WritingNode) => {})
  editor = undefined as unknown as Editor
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('The editor must not call a cloud API') }))
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  // ProseMirror's DOM selection code uses browser geometry unavailable in jsdom.
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, 0, 0) })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); await new Promise((resolve) => setTimeout(resolve, 5)); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('rich writing editor', () => {
  it('enables an empty document toolbar before typing or changing its selection', async () => {
    await render({ content: { type: 'doc', content: [{ type: 'paragraph' }] }, onUpload: async () => {} })
    expect(editor.view.dom.getAttribute('contenteditable')).toBe('true')
    expect(byLabel<HTMLButtonElement>('Bold').disabled).toBe(false)
    expect(byLabel<HTMLSelectElement>('Text style').disabled).toBe(false)
    expect(byLabel<HTMLButtonElement>('Insert image').disabled).toBe(false)
    expect(byLabel<HTMLButtonElement>('Insert video file').disabled).toBe(false)
    expect(byLabel<HTMLButtonElement>('Insert audio file').disabled).toBe(false)
    expect(changed).not.toHaveBeenCalled()
    click('Bold')
    expect(editor.isActive('bold')).toBe(true)
    expect(byLabel('Bold').getAttribute('aria-pressed')).toBe('true')
  })

  it('formats the selected text with real transactions and preserves the range through toolbar interactions', async () => {
    await render()
    range()
    expect(click('Bold').defaultPrevented).toBe(true)
    click('Italic'); click('Underline'); click('Strikethrough')
    expect(editor.state.selection.from).toBe(1)
    expect(editor.state.selection.to).toBe(6)
    expect(editor.getHTML()).toContain('<strong>')
    expect(editor.getHTML()).toContain('<em>')
    expect(editor.getHTML()).toContain('<u>')
    expect(editor.getHTML()).toContain('<s>')
    select('Font family', 'Georgia, serif')
    select('Font size', '24px')
    select('Highlight color', '#fff2a8')
    expect(editor.getAttributes('textStyle')).toMatchObject({ fontFamily: 'Georgia, serif', fontSize: '24px' })
    expect(editor.getAttributes('highlight').color).toBe('#fff2a8')
    expect(editor.state.selection.to).toBe(6)
    expect(() => validateWritingContent(changed.mock.lastCall![0])).not.toThrow()
    expect(byLabel('Bold').getAttribute('aria-pressed')).toBe('true')
    click('Undo')
    expect(editor.isActive('highlight')).toBe(false)
    click('Redo')
    expect(editor.isActive('highlight')).toBe(true)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('shows mixed font sizes until a single size is applied to the selection', async () => {
    await render()
    range(1, 6)
    select('Font size', '24px')
    range(1, 11)
    const size = byLabel<HTMLSelectElement>('Font size')
    expect(size.selectedOptions[0].textContent).toBe('Mixed sizes')
    select('Font size', '20px')
    expect(size.value).toBe('20px')
    expect(editor.state.selection.to).toBe(11)
  })

  it('supports keyboard marks, block styles, alignment, lists, links and dividers', async () => {
    await render()
    range()
    act(() => { editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', keyCode: 66, ctrlKey: true, bubbles: true, cancelable: true })) })
    expect(editor.isActive('bold')).toBe(true)
    act(() => { editor.commands.keyboardShortcut('Mod-u') })
    expect(editor.isActive('underline')).toBe(true)
    select('Text style', 'h2')
    click('Align center')
    expect(editor.getJSON().content?.[0]).toMatchObject({ type: 'heading', attrs: { level: 2, textAlign: 'center' } })
    select('Text style', 'quote')
    expect(editor.isActive('blockquote')).toBe(true)
    select('Text style', 'paragraph')
    expect(editor.isActive('blockquote')).toBe(false)
    click('Bullet list')
    expect(editor.isActive('bulletList')).toBe(true)
    click('Numbered list')
    expect(editor.isActive('orderedList')).toBe(true)
    click('Numbered list')
    range(7, 11)
    const shortcut = new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true })
    act(() => { editor.view.dom.dispatchEvent(shortcut) })
    expect(shortcut.defaultPrevented).toBe(true)
    const url = host.querySelector<HTMLInputElement>('.writing-editor-link-form input')!
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(url, 'https://example.com/evidence'); url.dispatchEvent(new Event('input', { bubbles: true })) })
    act(() => host.querySelector<HTMLFormElement>('.writing-editor-link-form')!.requestSubmit())
    expect(editor.getHTML()).toContain('href="https://example.com/evidence"')
    expect(editor.state.selection.from).toBe(7)
    expect(editor.state.selection.to).toBe(11)
    click('Unlink')
    expect(editor.getHTML()).not.toContain('<a ')
    act(() => { editor.commands.setTextSelection(editor.state.doc.content.size - 1) })
    click('Insert divider')
    expect(editor.getJSON().content?.some((node) => node.type === 'horizontalRule')).toBe(true)
    expect(() => validateWritingContent(normalizedWritingJSON(editor.getJSON())), JSON.stringify(normalizedWritingJSON(editor.getJSON()))).not.toThrow()
  })

  it('keeps the editor and selection on autosave echoes, and isolates a new document history', async () => {
    await render()
    const original = editor, body = editor.view.dom
    range()
    click('Bold')
    const echo = structuredClone(changed.mock.lastCall![0]) as WritingNode
    await render({ content: echo })
    expect(editor).toBe(original)
    expect(editor.view.dom).toBe(body)
    expect(editor.state.selection.from).toBe(1)
    expect(editor.state.selection.to).toBe(6)
    expect(host.textContent).not.toContain('Another version')
    await render({ documentId: 'doc-b', content: doc('A different document') })
    expect(editor).not.toBe(original)
    expect(editor.getText()).toBe('A different document')
    expect(editor.can().undo()).toBe(false)
    await until(() => original.isDestroyed)
  })

  it('preserves local edits when different content arrives and offers an explicit version choice', async () => {
    await render()
    act(() => { editor.commands.insertContent('Local ') })
    const localText = editor.getText()
    await render({ content: doc('Incoming remote revision') })
    expect(editor.getText()).toBe(localText)
    expect(host.textContent).toContain('Your current edits are still here')
    const keep = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Keep my version')!
    act(() => keep.click())
    expect(editor.getText()).toBe(localText)
    expect(host.textContent).not.toContain('Another version')
    await render({ content: doc('Another incoming revision') })
    const load = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Load incoming version')!
    act(() => load.click())
    expect(editor.getText()).toBe('Another incoming revision')
    expect(host.textContent).not.toContain('Another version of this document arrived')
  })

  it('makes read-only and preview views nonmutating while retaining page header and footer', async () => {
    await render({ editable: false, header: <h1>Document title</h1>, footer: <p>End of essay</p> })
    expect(editor.view.dom.getAttribute('contenteditable')).toBe('false')
    expect(byLabel<HTMLButtonElement>('Bold').disabled).toBe(true)
    act(() => { editor.commands.insertContent('Blocked ') })
    expect(editor.getText()).toBe('Alpha beta gamma')
    expect(changed).not.toHaveBeenCalled()
    await render({ preview: true, header: <h1>Document title</h1>, footer: <p>End of essay</p> })
    expect(host.querySelector('.writing-rich-toolbar')).toBeNull()
    expect(host.querySelector('.writing-editor-page h1')?.textContent).toBe('Document title')
    expect(host.querySelector('.writing-editor-page')?.textContent).toContain('End of essay')
    expect(editor.isEditable).toBe(false)
    await render({ preview: false })
    expect(editor.isEditable).toBe(true)
    expect(byLabel<HTMLButtonElement>('Bold').disabled).toBe(false)
  })

  it('inserts the plain-text Quine name into normal prose without source formatting', async () => {
    await render()
    range()
    const name = 'Willard Van Orman Quine'
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', { value: {
      files: [], types: ['text/plain'], getData: (type: string) => type === 'text/plain' ? name : '',
    } })
    act(() => { editor.view.dom.dispatchEvent(paste) })
    expect(editor.getHTML()).toContain('<p>' + name)
  })

  it('pastes a clickable URL immediately and renames that same link with Command K', async () => {
    await render()
    range(6, 6)
    const href = 'https://example.com/source'
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', { value: { files: [], getData: (type: string) => type === 'text/plain' ? href : '' } })
    act(() => { editor.view.dom.dispatchEvent(paste) })
    expect(editor.view.dom.querySelector('a')?.textContent).toBe(href)
    expect(byLabel('Pasted link appearance')).toBeTruthy()
    act(() => { editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true })) })
    const field = host.querySelector<HTMLInputElement>('.writing-editor-link-form input[maxlength="4000"]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Read the source')
      field.dispatchEvent(new Event('input', { bubbles: true }))
      host.querySelector<HTMLFormElement>('.writing-editor-link-form')!.requestSubmit()
    })
    expect(editor.view.dom.querySelector('a')?.textContent).toBe('Read the source')
    expect(editor.view.dom.querySelector('a')?.getAttribute('href')).toBe(href)
  })

  it.each([
    [{ type: 'writingTopicLink', attrs: { topicId: 'ayer', label: 'A. J. Ayer', thinker: true } }, 'topic', 'ayer'],
    [{ type: 'crmMention', attrs: { personId: 'contact', label: 'Ari Example' } }, 'person', 'contact'],
  ] as const)('turns two dashes and Space into a stable connected line', async (mention, kind, target) => {
    await render({ content: { type: 'doc', content: [
      { type: 'paragraph', content: [mention] },
      { type: 'paragraph', content: [{ type: 'text', text: '--' }] },
    ] } })
    const end = editor.state.doc.content.size - 1
    range(end, end)
    act(() => {
      const view = editor.view
      expect(view.someProp('handleTextInput', handler => handler(view, end, end, ' ', () => view.state.tr.insertText(' ')))).toBe(true)
      editor.commands.insertContent('A line about the previous mention.')
    })
    const saved = validateWritingContent(normalizedWritingJSON(editor.getJSON()))
    const [connected] = writingReferenceStructure(saved).connected
    expect(connected).toMatchObject({ line: { kind, target }, text: 'A line about the previous mention.' })
    await render({ documentId: 'reopened', content: saved })
    act(() => { expect(selectWritingPassage(editor, new URLSearchParams({ connected: connected.line.id }))).toBe('selected') })
    expect(editor.state.selection.from).toBe(connected.from)
  })

  it.each(['notebook', 'source', 'document'] as const)('connects a soft-break line with formatted text in the %s editor', async variant => {
    const sentence = 'A provincial governor in ancient Persia.'
    await render({ variant, content: { type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'writingTopicLink', attrs: { topicId: 'bessus', label: 'Bessus', thinker: true } },
      { type: 'text', text: ' was a member of the Achaemenid dynasty.' },
      { type: 'hardBreak' },
      { type: 'text', text: '--' },
      { type: 'text', text: sentence, marks: [{ type: 'bold' }] },
      { type: 'hardBreak' },
      { type: 'text', text: 'The next line stays separate.' },
    ] }] } })
    let end = 0
    editor.state.doc.descendants((node, pos) => { if (node.text === '--') end = pos + 2 })
    range(end, end)
    act(() => {
      const view = editor.view
      expect(view.someProp('handleTextInput', handler => handler(view, end, end, ' ', () => view.state.tr.insertText(' ')))).toBe(true)
    })
    const saved = validateWritingContent(normalizedWritingJSON(editor.getJSON()))
    expect(writingReferenceStructure(saved).connected).toMatchObject([{ line: { target: 'bessus' }, text: sentence }])
    expect(saved.content?.[1].content?.[0].marks).toEqual([{ type: 'bold' }])
    expect(saved.content?.[2].content?.[0].text).toBe('The next line stays separate.')
  })

  it('converts an existing dashed line from the notebook Format menu', async () => {
    await render({ variant: 'notebook', topics: [{ id: 'bessus', label: 'Bessus' }], content: { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Bessus was a satrap.' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '-- A note that was already typed.' }] },
    ] } })
    const end = editor.state.doc.content.size - 1
    range(end, end)
    click('Format text')
    const action = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Connect this line')!
    act(() => action.click())
    expect(writingReferenceStructure(editor.getJSON()).connected).toMatchObject([
      { line: { target: 'bessus' }, text: 'A note that was already typed.' },
    ])
  })

  it('preserves supported pasted HTML and removes remote resources and unsafe links before schema insertion', async () => {
    await render()
    const html = '<p style="text-align:center"><strong>Formatted</strong> <span style="font-size:12pt;color:#123456">paste</span><img src="https://tracker.invalid/pixel" onerror="alert(1)"><iframe src="https://tracker.invalid/frame"></iframe><a href="javascript:alert(1)">unsafe</a><svg><image href="https://tracker.invalid/svg"/></svg></p>'
    const clean = sanitizeWritingPasteHTML(html)
    expect(clean).not.toMatch(/tracker|javascript|onerror|iframe|<img|<svg/i)
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { files: [], types: ['text/html', 'text/plain'], getData: (type: string) => type === 'text/html' ? html : type === 'text/plain' ? 'Formatted paste unsafe' : '' } })
    act(() => { editor.view.dom.dispatchEvent(event) })
    expect(editor.getHTML()).toContain('<strong>Formatted</strong>')
    expect(editor.getHTML()).not.toMatch(/tracker|javascript|<iframe|<img|onerror/i)
    expect(editor.getHTML()).toContain('font-size: 16px')
    expect(() => validateWritingContent(normalizedWritingJSON(editor.getJSON())), JSON.stringify(normalizedWritingJSON(editor.getJSON()))).not.toThrow()
    expect(host.querySelector('img,iframe')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('retains media/embed JSON and delegates pasted files without loading external embeds', async () => {
    const attrs = { assetId: `writing-${'a'.repeat(64)}`, kind: 'image', name: 'Local photo', mime: 'image/png', alt: 'An image description', caption: 'A retained local image', width: 'wide' }
    const upload = vi.fn(async (_files: File[], current: Editor) => { current.commands.insertContent({ type: 'writingMedia', attrs }) })
    await render({ onUpload: upload })
    const file = new File(['fixture'], 'photo.png', { type: 'image/png' })
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { files: [file], getData: () => '' } })
    await act(async () => { editor.view.dom.dispatchEvent(event) })
    expect(event.defaultPrevented).toBe(true)
    expect(upload).toHaveBeenCalledWith([file], editor)
    act(() => { editor.commands.insertContent({ type: 'writingEmbed', attrs: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', provider: 'youtube' } }) })
    const json = normalizedWritingJSON(editor.getJSON())
    expect(json.content?.find((node) => node.type === 'writingMedia')?.attrs).toEqual(attrs)
    expect(json.content?.some((node) => node.type === 'writingEmbed')).toBe(true)
    expect(() => validateWritingContent(json)).not.toThrow()
    expect(host.querySelector('iframe')).toBeNull()
    await render({ documentId: 'media-copy', content: json })
    expect(normalizedWritingJSON(editor.getJSON())).toEqual(json)
    expect(host.querySelector('iframe')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('survives StrictMode and an Activity hide/reveal without resetting an unacknowledged local draft', async () => {
    const ready = (value: Editor) => { editor = value }
    const renderActivity = async (visible: boolean) => {
      await act(async () => root.render(<StrictMode><Activity mode={visible ? 'visible' : 'hidden'}><RichEditor documentId="activity-doc" content={initial()} onChange={changed} onReady={ready} /></Activity></StrictMode>))
    }
    await renderActivity(true)
    await until(() => !!editor && !editor.isDestroyed)
    range(1, 6); click('Bold')
    const content = normalizedWritingJSON(editor.getJSON())
    await renderActivity(false)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
    await renderActivity(true)
    await until(() => !!editor && !editor.isDestroyed && host.contains(editor.view.dom))
    expect(normalizedWritingJSON(editor.getJSON())).toEqual(content)
    expect(editor.state.selection.from).toBe(1)
    expect(editor.state.selection.to).toBe(6)
    expect(editor.isActive('bold')).toBe(true)
  })
})

describe('connected writing tools', () => {
  it('offers keyboard slash commands and keeps inserted tables valid and editable', async () => {
    await render()
    act(() => { editor.commands.setContent(doc('/tab')) })
    expect(host.querySelector('[role="listbox"][aria-label="Insert a block"]')).not.toBeNull()
    expect(host.querySelector('[role="option"]')?.textContent).toContain('Table')
    act(() => { editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    expect(editor.getJSON().content?.some((node) => node.type === 'table')).toBe(true)
    expect(editor.getText()).not.toContain('/tab')
    expect(host.querySelector('[role="listbox"]')).toBeNull()
    expect(() => validateWritingContent(normalizedWritingJSON(editor.getJSON()))).not.toThrow()
    act(() => { editor.commands.addRowAfter(); editor.commands.addColumnAfter() })
    expect(() => validateWritingContent(normalizedWritingJSON(editor.getJSON()))).not.toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('lets Escape dismiss a slash menu without destroying the typed text', async () => {
    await render()
    act(() => { editor.commands.setContent(doc('/heading')) })
    expect(host.querySelector('[role="listbox"]')).not.toBeNull()
    act(() => { editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(host.querySelector('[role="listbox"]')).toBeNull()
    expect(editor.getText()).toBe('/heading')
  })

  it('formats through the floating toolbar and inserts an accessible footnote', async () => {
    await render()
    range(1, 6)
    expect(host.querySelector('[role="toolbar"][aria-label="Selection formatting"]')).not.toBeNull()
    click('Selection Bold')
    expect(editor.getHTML()).toContain('<strong>Alpha</strong>')
    range(6, 6)
    click('Insert footnote')
    const input = host.querySelector<HTMLTextAreaElement>('.writing-editor-link-form textarea')!
    act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'An exact source and an aside.'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    act(() => host.querySelector<HTMLFormElement>('.writing-editor-link-form')!.requestSubmit())
    expect(editor.getHTML()).toContain('Footnote: An exact source and an aside.')
    expect(editor.getJSON().content?.[0].content?.some((node) => node.type === 'writingFootnote')).toBe(true)
    expect(() => validateWritingContent(normalizedWritingJSON(editor.getJSON()))).not.toThrow()
  })

  it('reorders complete heading sections with keyboard buttons and can undo the move', async () => {
    await render({ content: { type: 'doc', content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'First section' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'First body' }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Second section' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Second body' }] },
    ] } })
    const before = normalizedWritingJSON(editor.getJSON())
    click('Reorder sections'); click('Move First section down')
    expect(normalizedWritingJSON(editor.getJSON()).content?.[0].content?.[0].text).toBe('Second section')
    expect(normalizedWritingJSON(editor.getJSON()).content?.[3].content?.[0].text).toBe('First body')
    act(() => { editor.commands.undo() })
    expect(normalizedWritingJSON(editor.getJSON())).toEqual(before)
  })

  it('converts a completed known wiki topic to a canonical inline link without inventing unknown topics', async () => {
    await render({ topics: [{ id: 'topic-physics', label: 'Physics' }], content: doc('[[physics]') })
    act(() => { editor.commands.setTextSelection(editor.state.doc.content.size - 1); editor.view.someProp('handleTextInput', (handler) => handler(editor.view, editor.state.selection.from, editor.state.selection.to, ']', () => editor.state.tr.insertText(']'))) })
    expect(editor.getJSON().content?.[0].content?.[0]).toMatchObject({ type: 'writingTopicLink', attrs: { topicId: 'topic-physics', label: 'Physics' } })
    expect(() => validateWritingContent(normalizedWritingJSON(editor.getJSON()))).not.toThrow()
    act(() => { expect(selectWritingPassage(editor, new URLSearchParams('atom=1&topic=topic-physics'))).toBe('selected') })
    expect(editor.state.selection.toJSON()).toEqual({ type: 'node', anchor: 1 })
    expect(selectWritingPassage(editor, new URLSearchParams('atom=1&topic=other'))).toBe('changed')
    expect(selectWritingPassage(editor, new URLSearchParams('atom=999&topic=topic-physics'))).toBe('changed')
  })

  it('retains version-bound citations and rejects malformed provenance or unsafe source links', async () => {
    const citation: WritingNode = { type: 'writingCitation', attrs: { sourceId: 'source-a', versionId: 'version-a', sourceTitle: 'Original source', quote: 'Exact words', start: 10, end: 21, url: 'https://example.com/article', page: 3 } }
    const linked: WritingNode = { type: 'doc', content: [citation, { type: 'paragraph', content: [{ type: 'writingTopicLink', attrs: { topicId: 'topic-a', label: 'A topic' } }] }] }
    await render({ content: linked })
    expect(editor.getHTML()).toContain('data-source-version="version-a"')
    expect(editor.getHTML()).toContain('page 3')
    expect(normalizedWritingJSON(editor.getJSON())).toEqual(linked)
    expect(() => validateWritingContent({ type: 'doc', content: [{ ...citation, attrs: { ...citation.attrs, end: 22 } }] })).toThrow()
    expect(() => validateWritingContent({ type: 'doc', content: [{ ...citation, attrs: { ...citation.attrs, url: 'javascript:unsafe()' } }] })).toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('concepts in the writing editor', () => {
  it('fits the measured selection toolbar within a dialog with its own positioning origin', async () => {
    const modal = document.createElement('dialog')
    document.body.append(modal); modal.open = true; modal.append(host)
    const style = document.createElement('style')
    style.textContent = '.writing-selection-menu { position: fixed; }'
    modal.append(style)
    const originalRect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === modal) return new DOMRect(32, 18, 390, 600)
      if (this.classList.contains('writing-selection-menu')) return new DOMRect(
        32 + Number.parseFloat(this.style.left || '0'), 18 + Number.parseFloat(this.style.top || '0'), 304, 44,
      )
      return originalRect.call(this)
    })
    try {
      await render({ variant: 'notebook', conceptActions: { terms: [], resolve: vi.fn(), onQuote: vi.fn() } })
      vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ left: 410, right: 410, top: 128, bottom: 150 })
      range(1, 6)
      const rect = byLabel('Selection formatting').getBoundingClientRect()
      expect(rect.right).toBe(414)
      expect(rect.bottom).toBe(122)
    } finally { document.body.append(host); modal.remove() }
  })

  it('links selected wording, recognizes aliases across formatting, opens either link, and timestamps edits', async () => {
    const terms = [{ id: 'virtue', label: 'Virtù', aliases: ['virtue'] }]
    const resolve = vi.fn(async () => ({ id: 'virtue', name: 'Virtù' }))
    const onQuote = vi.fn()
    const content: WritingNode = { type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'Virtù and vir' }, { type: 'text', marks: [{ type: 'bold' }], text: 'tue' }, { type: 'text', text: ' develop.' },
    ] }] }
    await render({ content, topics: terms, conceptActions: { terms, resolve, onQuote } })
    expect(editor.view.dom.querySelectorAll('.writing-concept-mention').length).toBeGreaterThanOrEqual(2)
    expect(writingPassages(editor.getJSON())).toEqual([])
    range(1, 6)
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.writing-selection-menu button')].find(entry => entry.textContent === label)!
    await until(() => !!button('Make concept'))
    await act(async () => button('Make concept').click())
    expect(button('Open concept')).toBeTruthy()
    const [link] = writingPassages(editor.getJSON())
    expect(resolve).toHaveBeenCalledWith('Virtù')
    expect(link).toMatchObject({ text: 'Virtù', topicId: 'virtue', relation: 'concept', from: 1, to: 6 })
    expect(() => validateWritingContent(editor.getJSON())).not.toThrow()
    act(() => button('Quote').click())
    expect(onQuote).toHaveBeenCalledWith(expect.objectContaining({ text: 'Virtù', from: 1, to: 6 }))
    // Keep editing the prose while the link identity and original timestamp survive.
    act(() => editor.view.dispatch(editor.state.tr.insertText('x', 3)))
    const [edited] = writingPassages(editor.getJSON())
    expect(edited).toMatchObject({ id: link.id, text: 'Vixrtù', createdAt: link.createdAt })
    expect(edited.updatedAt).toBeGreaterThan(link.updatedAt)
    const explicit = editor.view.dom.querySelector<HTMLElement>('[data-passage-id]')!
    const recognized = editor.view.dom.querySelector<HTMLElement>('.writing-concept-mention')!
    for (const item of [explicit, recognized]) {
      location.hash = '#/write'
      act(() => item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })))
      expect(location.hash).toBe('#/topics?topic=virtue')
      location.hash = '#/write'
      act(() => item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
      expect(location.hash).toBe('#/topics?topic=virtue')
    }
  })

  it.each(['keyboard', 'selection menu'])('creates a notebook concept via %s, reopens the saved note, and follows the link', async input => {
    const actions = { terms: [], resolve: vi.fn(async () => ({ id: 'virtù', name: 'Virtù' })), onQuote: vi.fn() }
    await render({ variant: 'notebook', content: doc('Virtù and fortune.'), conceptActions: actions })
    expect(byLabel('Reading note')).toBe(editor.view.dom)
    expect(byLabel('Note formatting').textContent).toContain('Make concept')
    expect(host.querySelector('.writing-rich-toolbar')).toBeNull()
    range(1, 6)
    if (input === 'selection menu') {
      await act(async () => host.querySelector<HTMLButtonElement>('.writing-selection-menu .writing-make-concept')!.click())
    } else {
      await act(async () => editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'K', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })))
    }
    expect(actions.resolve).toHaveBeenCalledWith('Virtù')
    const saved = changed.mock.lastCall![0]
    await render({ variant: 'notebook', documentId: 'reopened', content: saved, conceptActions: actions })
    const link = editor.view.dom.querySelector<HTMLElement>('[data-writing-concept]')!
    expect(link.textContent).toBe('Virtù')
    location.hash = '#/bookshelf'
    act(() => link.dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true, cancelable: true })))
    expect(location.hash).toBe('#/bookshelf')
    act(() => link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
    expect(location.hash).toBe('#/topics?topic=virt%C3%B9')
  })

  it('finishes linking the original words when the selection menu closes during a save', async () => {
    let finish!: (topic: {id: string; name: string}) => void
    const pending = new Promise<{id: string; name: string}>(resolve => { finish = resolve })
    await render({ conceptActions: { terms: [], resolve: () => pending, onQuote: vi.fn() } })
    range(1, 6)
    act(() => host.querySelector<HTMLButtonElement>('.writing-make-concept')!.click())
    range(10, 10)
    expect(host.querySelector('.writing-selection-menu')).toBeNull()
    await act(async () => finish({id: 'alpha', name: 'Alpha'}))
    expect(writingPassages(editor.getJSON())).toEqual([expect.objectContaining({text: 'Alpha', topicId: 'alpha'})])
    expect(editor.state.selection.from).toBe(10)
  })

  it('saves the exact selected sentence as an example of a named entity', async () => {
    const resolve = vi.fn(async () => ({ id: 'p', name: 'Palantir' }))
    await render({ conceptActions: { terms: [], resolve, onQuote: vi.fn() } })
    range(1, 11)
    const opener = () => [...host.querySelectorAll<HTMLButtonElement>('.writing-selection-menu button')].find(el => el.textContent === 'Example of…')
    await until(() => !!opener())
    act(() => opener()!.click())
    const form = host.querySelector<HTMLFormElement>('.writing-concept-form')!, input = form.querySelector('input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Palantir')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(resolve).toHaveBeenCalledWith('Palantir')
    expect(writingPassages(editor.getJSON())).toEqual([expect.objectContaining({ text: 'Alpha beta', relation: 'example', topicId: 'p' })])
  })
})

it('links only an unchanged selection to its saved quotation and removes the annotation if its wording is edited', async () => {
  const content = doc('The original wording.')
  await render({ content })
  const selection = { doc: editor.state.doc, from: 5, to: 13, text: 'original' }
  expect(linkSavedQuote(editor, selection, 'quote-1', 'different')).toBe(false)
  act(() => { expect(linkSavedQuote(editor, selection, 'quote-1', 'original')).toBe(true) })
  expect(validateWritingContent(editor.getJSON())).toEqual(expect.objectContaining({ type: 'doc' }))
  const saved = editor.view.dom.querySelector<HTMLAnchorElement>('[data-saved-quote]')!
  expect(saved.textContent).toBe('original')
  expect(saved.getAttribute('href')).toBe('#/quotes?quote=quote-1')
  const authorship = writingAuthorshipMessages(editor.getJSON())
  expect(authorship.filter(message => message.role === 'third-party').map(message => message.text)).toEqual(['original'])
  act(() => editor.view.dispatch(editor.state.tr.insertText('x', 8)))
  expect(editor.view.dom.querySelector('[data-saved-quote]')).toBeNull()
  expect(linkSavedQuote(editor, selection, 'quote-2', 'original')).toBe(false)
})

it('gives source notes full formatting and keeps strokes editable across a reopen', async () => {
  await render({ variant: 'source' })
  range(1, 6)
  select('Selection highlight color', '#bfdbfe')
  expect(editor.isActive('highlight', { color: '#bfdbfe' })).toBe(true)
  const sketchButton = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Sketch')!
  act(() => sketchButton.click())
  await until(() => !!host.querySelector('.writing-sketch svg[aria-label]'))
  const board = byLabel<HTMLElement>('Freehand sketch')
  for (const key of [' ', 'ArrowRight', 'ArrowDown', ' ']) {
    act(() => board.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  }
  const saved = normalizedWritingJSON(editor.getJSON())
  expect(saved.content?.[0].content?.map(part => part.text).join('')).toBe('Alpha beta gamma')
  expect(saved.content?.[1]).toMatchObject({ type: 'writingSketch', attrs: { strokes: [{ points: [[400,130],[408,130],[408,138]] }] } })
  const copied = sanitizeWritingPasteHTML(editor.getHTML())
  act(() => editor.commands.setContent(copied))
  expect(normalizedWritingJSON(editor.getJSON()).content?.[1]).toEqual(saved.content?.[1])
  expect(sanitizeWritingPasteHTML('<figure data-writing-sketch="invalid">Sketch</figure>')).not.toContain('data-writing-sketch')
  await render({ variant: 'source', documentId: 'reopen-drawing', content: saved })
  await until(() => !!host.querySelector('[aria-label="Edit sketch"]'))
  click('Edit sketch'); click('Undo last stroke')
  expect(normalizedWritingJSON(editor.getJSON()).content?.[1].attrs?.strokes).toEqual([])
  await render({ variant: 'source', documentId: 'read-only', content: saved, preview: true })
  await until(() => !!host.querySelector('.writing-sketch svg path'))
  expect(host.querySelector('[aria-label="Sketch tools"]')).toBeNull()
  expect(host.querySelector('.writing-sketch svg path')).not.toBeNull()
})

it.each([false, true])('copies a focused authored mailto before editor Enter navigation (preview=%s)', async preview => {
  const writeText = vi.fn(async () => {})
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  const open = vi.spyOn(window, 'open').mockImplementation(() => null)
  const content: WritingNode = { type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'Mail', marks: [{ type: 'link', attrs: { href: 'mailto:mail%2Bink@example.test?subject=Note&to=team%40example.test' } }] },
    { type: 'text', text: ' Page', marks: [{ type: 'link', attrs: { href: 'https://example.test/' } }] },
  ] }] }
  try {
    await act(async () => root.render(<><EmailClipboard /><RichEditor documentId="email-link-test" content={content} preview={preview} onChange={changed} onReady={e => { editor = e }} /></>))
    await until(() => !!editor && !!host.querySelector('a[href^="mailto"]'))
    const mail = host.querySelector<HTMLAnchorElement>('a[href^="mailto"]')!, site = host.querySelector<HTMLAnchorElement>('a[href^="https"]')!
    expect(mail.getAttribute('tabindex')).toBe('0')
    const enter = () => new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    await act(async () => { mail.focus(); mail.dispatchEvent(enter()) })
    expect(writeText).toHaveBeenCalledExactlyOnceWith('mail+ink@example.test, team@example.test')
    expect(host.querySelector('.email-copy-feedback')?.textContent).toBe('Email address copied')
    expect(open).not.toHaveBeenCalled()
    await act(async () => { site.focus(); site.dispatchEvent(enter()) })
    expect(open).toHaveBeenCalledWith('https://example.test/', '_blank', 'noopener,noreferrer')
    expect(writeText).toHaveBeenCalledTimes(1)
  } finally {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

it('indents and outdents a reading-note paragraph with Tab and Shift+Tab', async () => {
  await render({ variant: 'notebook' })
  const body = editor.view.dom
  const pressTab = (shiftKey: boolean) => act(() => {
    body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }))
  })
  pressTab(false)
  expect(validateWritingContent(normalizedWritingJSON(editor.getJSON())).content?.[0].attrs?.indent).toBe(1)
  pressTab(true)
  expect(editor.state.doc.firstChild?.attrs.indent).toBeNull()
})

it.each(['document', 'source', 'notebook'] as const)('turns typed double hyphens into an em dash and keeps the triple-hyphen divider in %s', async variant => {
  await render({ variant, content: doc('A thought -') })
  const typeHyphen = () => {
    const { view, state } = editor
    const { from, to } = state.selection
    const handled = view.someProp('handleTextInput', run => run(view, from, to, '-', () => state.tr.insertText('-')))
    if (!handled) view.dispatch(state.tr.insertText('-'))
  }
  act(() => { editor.commands.setTextSelection(editor.state.doc.content.size - 1); typeHyphen() })
  expect(editor.state.doc.textContent).toBe('A thought —')
  act(() => { editor.commands.enter(); typeHyphen(); typeHyphen(); typeHyphen() })
  expect(editor.getJSON().content?.map(node => node.type)).toEqual(['paragraph', 'horizontalRule', 'paragraph'])
})

it('turns [] into a checklist and restores its checked state from saved content', async () => {
  await render({ content: doc('[') })
  act(() => {
    editor.commands.setTextSelection(2)
    const view = editor.view
    expect(view.someProp('handleTextInput', run => run(view, 2, 2, ']', () => view.state.tr.insertText(']')))).toBe(true)
    editor.commands.insertContent('Review notes')
  })
  const checkbox = host.querySelector<HTMLInputElement>('input[type=checkbox]')!
  expect(checkbox.checked).toBe(false)
  act(() => checkbox.click())
  const content = validateWritingContent(normalizedWritingJSON(editor.getJSON()))
  expect(content.content?.[0].content?.[0].attrs?.checked).toBe(true)
  await render({ documentId: 'reopened-checklist', content })
  expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked).toBe(true)
  expect(editor.getText()).toContain('Review notes')
})

it('shows complete attributed web excerpts as a block and keeps ordinary links inline', async () => {
  const excerpt = 'Exact words from the article. - Copied from example.com'
  const link = { type: 'link', attrs: { href: 'https://example.com/' } }
  await render({ content: { type: 'doc', content: [excerpt, 'Read the article'].map(text => ({
    type: 'paragraph', content: [{ type: 'text', text, marks: [link] }],
  })) } })
  const block = host.querySelector('.writing-quote-block')
  expect(block?.textContent).toBe(excerpt)
  expect(block?.querySelector('a')?.getAttribute('href')).toBe('https://example.com/')
  expect(host.querySelectorAll('.writing-quote-block')).toHaveLength(1)
})

it('gives an existing saved quote its own block inside a bullet list', async () => {
  await render({ content: { type: 'doc', content: [{ type: 'bulletList', content: [
    { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'My note' }] }] },
    { type: 'listItem', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'We won’t run out of compassion.', marks: [{ type: 'writingQuote', attrs: { quoteId: 'quote-1' } }] },
    ] }] },
  ] }] } })
  expect(host.querySelectorAll('li > .writing-quote-block')).toHaveLength(1)
  expect(host.querySelector('li > .writing-quote-block a')?.getAttribute('href')).toBe('#/quotes?quote=quote-1')
})
