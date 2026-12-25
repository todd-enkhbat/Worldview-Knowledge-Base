// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { crmRichContent, crmRichMarkdown, mountCrmEditor, renderCrmText } from '../../src/crm/richText.ts'

let host: HTMLDivElement, instance: ReturnType<typeof mountCrmEditor> | undefined
beforeEach(() => {
  host = document.createElement('div'); document.body.append(host)
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() })
})
afterEach(() => { instance?.destroy(); instance = undefined; host.remove() })
const body = () => host.querySelector<HTMLElement>('[role="textbox"]')!
const editor = () => (body() as HTMLElement & { editor: Editor }).editor
const click = (label: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click()

describe('CRM rich text', () => {
  it('round trips formatted paragraphs, bullets, numbered facts, quotes and safe links', () => {
    const source = '**Investor** with *space* focus.\n\n- Market: $20B\n- [Source](https://example.com/)\n\n1. First\n2. Second\n\n> A useful quote'
    const saved = crmRichMarkdown(crmRichContent(source)).trimEnd()
    renderCrmText(host, saved)
    expect(host.querySelector('strong')?.textContent).toBe('Investor')
    expect(host.querySelector('em')?.textContent).toBe('space')
    expect(host.querySelectorAll('ul li')).toHaveLength(2)
    expect(host.querySelectorAll('ol li')).toHaveLength(2)
    expect(host.querySelector('a')?.href).toBe('https://example.com/')
    expect(host.querySelector('blockquote')?.textContent).toContain('A useful quote')
  })
  it('keeps literal Markdown punctuation and unsafe markup as text', () => {
    const saved = crmRichMarkdown({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A *literal* [bracket] _value_ \\ path' }] }] })
    renderCrmText(host, saved)
    expect(host.textContent).toBe('A *literal* [bracket] _value_ \\ path')
    renderCrmText(host, '<img src=x onerror=alert(1)> [bad](javascript:alert(1))')
    expect(host.querySelector('img,script,a')).toBeNull()
    expect(host.textContent).toContain('<img')
  })
  it('applies toolbar marks and lists, saves Markdown, and restores a saved draft', () => {
    const changed = vi.fn()
    instance = mountCrmEditor(host, { label: 'New note', value: 'A fact', onChange: changed })
    editor().commands.setTextSelection({ from: 1, to: 7 })
    click('Bold (⌘B)')
    expect(instance.value).toBe('**A fact**')
    click('Bullet list')
    expect(instance.value).toBe('- **A fact**')
    expect(changed).toHaveBeenCalledWith('- **A fact**')
    instance.setValue('Saved *context*')
    expect(body().querySelector('em')?.textContent).toBe('context')
    instance.setDisabled(true)
    expect(body().getAttribute('contenteditable')).toBe('false')
    expect(host.querySelector<HTMLButtonElement>('button')?.disabled).toBe(true)
    instance.setDisabled(false)
    instance.setValue('')
    expect(body().textContent).toBe('')
  })
  it('opens links with Command-K, preserves selection, rejects unsafe URLs and does not submit the parent form', () => {
    instance = mountCrmEditor(host, { label: 'Interaction context', value: 'Read this' })
    editor().commands.setTextSelection({ from: 1, to: 5 })
    const key = new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true })
    body().dispatchEvent(key)
    expect(key.defaultPrevented).toBe(true)
    const input = host.querySelector<HTMLInputElement>('[aria-label="Link URL"]')!
    expect(document.activeElement).toBe(input)
    input.value = 'javascript:alert(1)'; click('Apply link')
    expect(host.querySelector('[role="status"]')?.textContent).toContain('http')
    input.value = 'https://example.com/path'; click('Apply link')
    expect(instance.value).toBe('[Read](https://example.com/path) this')
    expect(body().querySelector('a')?.getAttribute('href')).toBe('https://example.com/path')
  })
  it('pastes Markdown as formatted content while dropping supplied remote HTML', () => {
    instance = mountCrmEditor(host, { label: 'New note' })
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { getData: (type: string) => type === 'text/plain' ? '**Fact**\n\n- First\n- Second' : '<img src="https://tracker.example/pixel">' } })
    body().dispatchEvent(event)
    expect(body().querySelector('strong')?.textContent).toBe('Fact')
    expect(body().querySelectorAll('li')).toHaveLength(2)
    expect(body().querySelector('img')).toBeNull()
  })
})

it('keeps keyboard formatting and links available without a toolbar', () => {
  instance=mountCrmEditor(host,{label:'Quick interaction',toolbar:false,value:'A fact'})
  expect(host.querySelector('[role="toolbar"]')).toBeNull()
  editor().commands.setTextSelection({from:1,to:7})
  body().dispatchEvent(new KeyboardEvent('keydown',{key:'b',ctrlKey:true,bubbles:true,cancelable:true}))
  expect(instance.value).toBe('**A fact**')
  body().dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true}))
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Link URL')
})

it('offers a shorter saved company name and saves the selected mention as a link', async () => {
  const href = 'http://127.0.0.1:5173/#/people?tab=companies&company=earth-one'
  const searchMentions = vi.fn(async (name: string) => name === 'Earth One' ? [{ label: 'Earth One', kind: 'Company', href }] : [])
  instance = mountCrmEditor(host, { label: 'New note', searchMentions })
  editor().commands.insertContent('@Earth One Gstaad')
  await vi.waitFor(() => expect(host.querySelector('[role=option]')?.textContent).toBe('Earth One · Company'))
  expect(searchMentions.mock.calls.map(([query]) => query)).toEqual(['Earth One Gstaad', 'Earth One'])
  body().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  renderCrmText(host, instance.value)
  expect(host.querySelector('a')?.href).toBe(href)
})

it('links unambiguous saved names even when the note is saved without picking a suggestion', async () => {
  const { resolveCrmNoteMentions } = await import('../../src/crm/richText.ts')
  const href = 'http://127.0.0.1:5173/#/people?tab=companies&company=earth-one'
  const search = async (query: string) => query === 'Earth One' ? [{ label: 'Earth One', kind: 'Company', href }] : []
  for (const text of ['Earth One', '@Earth One Gstaad', '@Earth One, Gstaad 2025']) {
    renderCrmText(host, await resolveCrmNoteMentions(text, search))
    expect(host.textContent).toBe(text)
    expect(host.querySelector('a')?.href).toBe(href)
  }
  expect(await resolveCrmNoteMentions('Earth One is an interesting company', search)).toBe('Earth One is an interesting company')
})

it('narrows visible people immediately and cancels the pending lookup on selection', async () => {
  vi.useFakeTimers()
  try {
    const href = 'http://127.0.0.1:5173/#/people?person=ada'
    const searchMentions = vi.fn(async () => [
      { label: 'Alan Turing', kind: 'Person', href: href + '2' },
      { label: 'Ada Lovelace', kind: 'Person', href },
    ])
    instance = mountCrmEditor(host, { label: 'New note', searchMentions })
    editor().commands.insertContent('@A')
    await vi.advanceTimersByTimeAsync(80)
    expect(host.querySelectorAll('[role=option]')).toHaveLength(2)
    editor().commands.insertContent('d')
    expect(host.querySelector('[role=option]')?.textContent).toBe('Ada Lovelace · Person')
    body().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    await vi.advanceTimersByTimeAsync(400)
    expect(searchMentions).toHaveBeenCalledTimes(1)
    expect(instance.value).toContain(href)
    expect(host.querySelector('[role=option]')).toBeNull()
  } finally { vi.useRealTimers() }
})

it('keeps a pasted name fragment inside the active mention', async () => {
  const searchMentions = vi.fn(async () => [])
  instance = mountCrmEditor(host, { label: 'New note', searchMentions })
  editor().commands.insertContent('@Thom')
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => 'as' } })
  body().dispatchEvent(event)
  expect(instance.value).toBe('@Thomas')
  await vi.waitFor(() => expect(searchMentions).toHaveBeenCalledWith('Thomas', expect.any(AbortSignal)))
})


it.each(['Person', 'Company'])('saves an autocomplete selection as a CRM %s link', async kind => {
  const label = kind === 'Company' ? 'Infinity Constellation' : 'Charlie Songhurst'
  const href = 'http://127.0.0.1:5173/#/people?' + (kind === 'Company' ? 'tab=companies&company=1' : 'person=2')
  instance = mountCrmEditor(host, { label: 'New note', searchMentions: async () => [{ kind, label, href }] })
  editor().commands.insertContent('Board & advisors for @' + label)
  expect(host.querySelector('[role=listbox]')?.textContent).toBe('Searching CRM…')
  await vi.waitFor(() => expect(host.querySelector('[role=option]')?.textContent).toBe(label + ' · ' + kind))
  expect(body().querySelector('.crm-mention-match')?.textContent).toBe('@' + label)
  expect(body().querySelector('a')).toBeNull()
  const key = kind === 'Company' ? 'Tab' : 'Enter'
  body().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  expect(body().querySelector('.crm-mention-match')).toBeNull()
  const saved = instance.value
  renderCrmText(host, saved)
  expect(host.querySelector('a')?.href).toBe(href)
  expect(host.querySelector('a')?.textContent).toBe('@' + label)
})

it('saves checkbox changes and restores tasks alongside regular bullets', () => {
  instance = mountCrmEditor(host, { label: 'Notes', value: '[' })
  editor().commands.setTextSelection(2)
  const view = editor().view
  view.someProp('handleTextInput', run => run(view, 2, 2, ']', () => view.state.tr.insertText(']')))
  editor().commands.insertContent('Follow up')
  host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click()
  expect(instance.value).toBe('- [x] Follow up')
  renderCrmText(host, instance.value + '\n- [ ] **Next**\n- Regular')
  expect(Array.from(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]'), box => box.checked)).toEqual([true, false])
  expect(host.querySelector('strong')?.textContent).toBe('Next')
  expect(host.textContent).toContain('Regular')
})

it('preserves folder references through edits and rejects arbitrary app routes', () => {
  const source = 'Read [@Week one](#/library?source=article-1&folder=science) and [@Notes](#/write?doc=draft-1)'
  expect(crmRichMarkdown(crmRichContent(source)).trimEnd()).toBe(source)
  expect(crmRichMarkdown(crmRichContent('[other](#/settings)'))).not.toContain('#/settings')
})
