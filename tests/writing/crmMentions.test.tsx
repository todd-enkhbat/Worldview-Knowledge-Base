// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Editor } from '@tiptap/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { selectWritingPassage } from '../../src/writing/passageNavigation.ts'
import RichEditor from '../../src/writing/RichEditor.tsx'
import { closeRepo, getStore, initRepo } from '../../src/data/repo.ts'
import { createMemoryStore } from '../../src/data/memoryStore.ts'
import { createCrmRecord } from '../../src/crm/model.ts'
import { mentionQuery, mentionedPeople } from '../../src/writing/crmMentionModel.ts'
import { plainTextFromWriting, validateWritingContent } from '../../src/writing/model.ts'
import { normalizedWritingJSON, sanitizeWritingPasteHTML } from '../../src/writing/extensions.ts'
const mocks = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../../src/crm/client.ts', () => ({ crmGet: mocks.get, personName: (person: { fullName: string }) => person.fullName }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let host: HTMLDivElement, root: Root, editor: Editor
beforeEach(async () => {
  await initRepo({ store: createMemoryStore() })
  editor = undefined as unknown as Editor
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  mocks.get.mockReset().mockResolvedValue({ rows: [createCrmRecord('people', { id: 'todd', fullName: 'Todd Enkhbat', jobTitle: 'Nomos Orbital' }), createCrmRecord('people', { id: 'tom', fullName: 'Tom Smith' })] })
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() })
  await act(async () => root.render(<RichEditor documentId="mention-test" content={{ type: 'doc', content: [{ type: 'paragraph' }] }} onChange={() => {}} onReady={value => { editor = value }} />))
  await wait(() => !!editor && !editor.isDestroyed)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); document.querySelectorAll('.writing-crm-picker').forEach(element => element.remove()); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); await closeRepo() })
async function wait(check: () => boolean) { for (let n = 0; n < 100 && !check(); n++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) }); expect(check()).toBe(true) }
it('selects a CRM person with @ and the keyboard and persists a styled stable contact link', async () => {
  await act(async () => { editor.commands.insertContent('@To') })
  await wait(() => !!document.querySelector('[role="option"]'))
  expect(mocks.get.mock.calls[0][0]).toBe('mention-people')
  await act(async () => { editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
  const content = validateWritingContent(normalizedWritingJSON(editor.getJSON()))
  expect([...mentionedPeople(content)]).toEqual(['tom'])
  expect(plainTextFromWriting(content)).toBe('@Tom Smith ')
  expect(host.querySelector('.writing-crm-mention')?.getAttribute('href')).toBe('#/people?person=tom')
  expect(document.querySelector('.writing-crm-picker')).toBeNull()
  await act(async () => { editor.commands.setContent(content) })
  expect(host.querySelector('.writing-crm-mention')?.textContent).toBe('@Tom Smith')
})
it('recognizes long Unicode mentions and source searches at the end of a long paragraph', async () => {
  const name = '𐐀'.repeat(80)
  await act(async () => { editor.commands.insertContent('word '.repeat(1000) + '@@' + name) })
  expect(mentionQuery(editor)).toMatchObject({ thinker: true, query: name })
  await act(async () => { editor.commands.insertContent(' [[The Republic') })
  expect(document.querySelector('.writing-crm-picker')?.textContent).toContain('Books, articles & sources')
  await act(async () => { editor.commands.insertContent(']') })
  expect(document.querySelector('.writing-crm-picker')).toBeNull()
})
it('allows an escaped literal @ and never starts mentions inside email addresses or code', async () => {
  await act(async () => { editor.commands.insertContent('name@example.com') })
  expect(mentionQuery(editor)).toBeNull()
  await act(async () => { editor.commands.setContent({ type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: '@Todd' }] }] }); editor.commands.setTextSelection(6) })
  expect(mentionQuery(editor)).toBeNull()
  await act(async () => { editor.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }] }); editor.commands.insertContent('@') })
  await wait(() => !!document.querySelector('.writing-crm-picker'))
  await act(async () => { editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
  expect(document.querySelector('.writing-crm-picker')).toBeNull()
  expect(editor.getText()).toBe('@')
})

it('preserves stable CRM mentions when copying rich content between documents', async () => {
  const html = sanitizeWritingPasteHTML('<p>Met <a data-crm-person="todd" href="#/people?person=todd">@Todd Enkhbat</a> today.</p>')
  await act(async () => { editor.commands.setContent(html) })
  expect([...mentionedPeople(normalizedWritingJSON(editor.getJSON()))]).toEqual(['todd'])
  expect(editor.getText()).toBe('Met @Todd Enkhbat today.')
})

it('filters each keystroke locally without refetching and shows a clear no-match result', async () => {
  await wait(() => mocks.get.mock.calls.length === 1)
  await act(async () => { editor.commands.insertContent('@rohan') })
  await wait(() => !!document.querySelector('.writing-crm-picker [role="status"]')?.textContent?.includes('No person or company'))
  expect(document.querySelector('.writing-crm-picker')?.textContent).not.toContain('Finding people')
  await act(async () => { editor.commands.selectAll(); editor.commands.insertContent('@Todd') })
  await wait(() => !!document.querySelector('[role="option"]'))
  expect(document.querySelector('[role="option"]')?.textContent).toContain('Todd Enkhbat')
  expect(mocks.get).toHaveBeenCalledTimes(1)
})

it('replaces a stalled contact load with a retry action instead of an endless spinner', async () => {
  mocks.get.mockImplementation(() => new Promise(() => {}))
  vi.useFakeTimers()
  await act(async () => { window.dispatchEvent(new Event('worldview:crm-changed')); editor.commands.insertContent('@rohan') })
  await act(async () => { await vi.advanceTimersByTimeAsync(4001) })
  expect(document.querySelector('.writing-crm-picker')?.textContent).toContain('Contact search took too long')
  expect(document.querySelector('.writing-crm-picker')?.textContent).toContain('Retry search')
})

it('shows the saved CRM portrait in mention suggestions and falls back when it fails', async () => {
  const portraitId = `crm-avatar-${'a'.repeat(64)}`
  await getStore().putBlob({ meta: { id: portraitId, kind: 'image', mime: 'image/png', bytes: 3, createdAt: 1, nodeId: null }, data: new Blob(['png'], { type: 'image/png' }) })
  const BaseURL = URL
  vi.stubGlobal('URL', class extends BaseURL { static override createObjectURL() { return 'blob:mention-portrait' } static override revokeObjectURL() {} })
  mocks.get.mockResolvedValue({ rows: [createCrmRecord('people', { id: 'rohan', fullName: 'Rohan Anil', avatarAssetId: portraitId })] })
  await act(async () => { window.dispatchEvent(new Event('worldview:crm-changed')) })
  await act(async () => { editor.commands.insertContent('@Rohan') })
  await wait(() => document.querySelector('.writing-crm-picker img')?.getAttribute('src') === 'blob:mention-portrait')
  await act(async () => { document.querySelector('.writing-crm-picker img')!.dispatchEvent(new Event('error')) })
  expect(document.querySelector('.writing-crm-picker img')).toBeNull()
  expect(document.querySelector('.writing-crm-picker .crm-avatar')?.textContent).toBe('RA')
})

it('inserts a company independently of people, including after rich paste', async () => {
  mocks.get.mockResolvedValue({rows:[],companies:[{id:'lab',name:'Thinking Machines Lab'}]})
  await act(async () => { window.dispatchEvent(new Event('worldview:crm-changed')); editor.commands.insertContent('@Thinking') })
  await wait(()=>!!document.querySelector('[role=option]'))
  await act(async()=>{ editor.view.dom.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})) })
  const content=validateWritingContent(normalizedWritingJSON(editor.getJSON()))
  expect([...mentionedPeople(content)]).toEqual([])
  expect(plainTextFromWriting(content)).toBe('@Thinking Machines Lab ')
  await act(async()=>{editor.commands.setContent(sanitizeWritingPasteHTML(editor.getHTML()))})
  expect(host.querySelector('.writing-company-mention')?.getAttribute('href')).toBe('#/people?tab=companies&company=lab')
})

it.each([
  ['company', 'crmCompanyMention', 'companyId'],
  ['person', 'crmMention', 'personId'],
])('opens the intended %s mention after edits move it past another mention of the same record', async (kind, type, field) => {
  const mention = (mentionId: string) => ({
    type, attrs: { [field]: 'lab', label: 'Thinking Machines Lab', mentionId },
  })
  const link = new URLSearchParams({ [kind]: 'lab', atom: '1', mention: 'second' })
  await act(async () => {
    editor.commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [
      mention('first'), { type: 'text', text: ' later ' }, mention('second'),
    ] }] })
    expect(selectWritingPassage(editor, link)).toBe('selected')
    expect(editor.state.doc.nodeAt(editor.state.selection.from)?.attrs.mentionId).toBe('second')
    editor.commands.deleteSelection()
    expect(selectWritingPassage(editor, link)).toBe('changed')
  })
})
