// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { mountOrganizationEditor } from '../../extensions/worldview-reader/organization-ui.js'

let dispose: (() => void) | undefined
afterEach(() => { dispose?.(); document.body.replaceChildren() })
const settle = async () => { await new Promise(resolve => setTimeout(resolve, 0)) }
async function setup() {
  const host = document.createElement('div'); document.body.append(host)
  let record = { id: 'ada', revision: 3, fullName: 'Ada', emails: ['ada@example.org', 'other@example.org'], phones: [] }
  const model = () => ({ record, affiliations: [{ id: 'school', kind: 'education', organization: 'Berkeley', evidence: [] }], connections: [], groups: [], memberships: [], fields: [], interactions: [], notes: [], tasks: [], history: [] })
  const request = vi.fn(async (payload: Record<string, unknown>) => {
    if (payload.action === 'edit') record = { ...record, ...payload.patch as object, revision: record.revision + 1 }
    return model()
  })
  dispose = mountOrganizationEditor(host, { request, personLink() {}, companyLink() {}, onChange() {}, entityType: 'person' })
  await settle()
  const click = (label: string) => (host.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click()
  return { host, request, click }
}

it('edits a single email, preserves other values, and returns focus to the saved value', async () => {
  const f = await setup(); f.click('Edit email addresses')
  const input = f.host.querySelector('.reader-inline-form input') as HTMLInputElement
  expect(document.activeElement).toBe(input)
  input.value = 'new@example.org'; input.form!.requestSubmit(); await settle()
  expect(f.request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'edit', revision: 3, patch: { emails: ['new@example.org', 'other@example.org'] } }))
  expect(f.host.querySelector('.reader-inline-form')).toBeNull()
  expect(document.activeElement?.textContent).toBe('new@example.org')
})

it('cancels without saving and keeps a failed draft open while preventing navigation', async () => {
  const f = await setup(); f.click('Add phone numbers')
  let input = f.host.querySelector('.reader-inline-form input') as HTMLInputElement
  input.value = '+1 555 0123'
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(f.request).toHaveBeenCalledTimes(1)
  f.click('Edit school'); input = f.host.querySelector('.reader-inline-form input') as HTMLInputElement
  input.value = 'Columbia University'; f.request.mockRejectedValueOnce(Error('Connection lost. Try saving again.'))
  input.form!.requestSubmit(); await settle()
  expect(input.value).toBe('Columbia University'); expect(input.disabled).toBe(false)
  expect(f.host.textContent).toContain('Connection lost')
  ;(f.host.querySelector('nav button:nth-child(4)') as HTMLButtonElement).click()
  expect(f.host.querySelector('section[aria-label="Details"]')?.hasAttribute('hidden')).toBe(false)
  expect(document.activeElement).toBe(input)
})

it('suggests saved companies with their websites and links the selected identity on save', async () => {
  const f = await setup(); f.click('Add company')
  const input = f.host.querySelector('.reader-inline-form input') as HTMLInputElement
  f.request.mockResolvedValueOnce({ suggestions: [{ id: 'core', name: 'Core Automation', domain: 'coreauto.com', website: 'https://coreauto.com', logoUrl: 'https://coreauto.com/icon.png', source: 'CRM' }] } as never)
  input.value = 'coreauto'; input.dispatchEvent(new Event('input')); await settle()
  expect(f.host.querySelector('[role="option"]')?.textContent).toContain('coreauto.com')
  expect(f.host.querySelector('[role="option"] img')?.getAttribute('src')).toBe('https://coreauto.com/icon.png')
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  expect(input.value).toBe('Core Automation')
  expect(f.request).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'affiliation' }))
  input.form!.requestSubmit(); await settle()
  expect(f.request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'affiliation', organizationId: 'core', organization: 'Core Automation', organizationUrl: 'https://coreauto.com' }))
})

it('offers a context menu removal for individual work and school entries', async () => {
  const f = await setup()
  const trigger = f.host.querySelector<HTMLButtonElement>('[aria-label="Actions for Berkeley"]')!
  expect(trigger).not.toBeNull(); trigger.click()
  expect(f.request).toHaveBeenCalledTimes(1)
  ;([...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === 'Remove from contact') as HTMLButtonElement).click(); await settle()
  expect(f.request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'remove-affiliation', affiliationId: 'school', revision: 3 }))
})
it('shows an Undo action after removing a contact entry', async () => {
  const f = await setup()
  f.request.mockResolvedValueOnce({ record: { id: 'ada', revision: 4 }, affiliations: [], connections: [], groups: [], memberships: [], fields: [], interactions: [], notes: [], tasks: [], history: [], undo: { action: 'undo-affiliation-removal', historyId: 'history', revision: 4 } } as never)
  f.click('Actions for Berkeley'); ([...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === 'Remove from contact') as HTMLButtonElement).click(); await settle()
  const undo = [...f.host.querySelectorAll('button')].find(button => button.textContent === 'Undo')!
  expect(undo).toBeDefined(); undo.click(); await settle()
  expect(f.request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'undo-affiliation-removal', historyId: 'history', revision: 4 }))
})

it('opens a linked contact from one roster row and reveals search only when linking someone', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const model = {
    record: { id: 'company', name: 'Example' }, groups: [], memberships: [], fields: [], interactions: [], notes: [], tasks: [], history: [],
    people: [{ id: 'ada', name: 'Ada Example', jobTitle: 'Engineer', avatarAssetId: 'saved-photo' }],
  }
  const request = vi.fn(async (fields: Record<string, unknown>) => {
    if (fields.action === 'people-portraits') return { record: {}, portraits: {} }
    if (fields.action === 'find-people') return { record: {}, people: [...model.people, { id: 'grace', name: 'Grace Example' }] }
    return model
  })
  const open = vi.fn()
  dispose = mountOrganizationEditor(host, { request, personLink: open, companyLink() {}, onChange() {} })
  await settle()
  host.querySelector<HTMLButtonElement>('button[aria-label="People"]')!.click()
  const row = host.querySelector<HTMLButtonElement>('[aria-label="Open Ada Example"]')!
  expect(row.textContent).toContain('Engineer')
  expect(request).toHaveBeenCalledWith({ action: 'people-portraits', personIds: ['ada'] })
  row.click()
  expect(open).toHaveBeenCalledWith('ada')
  const toggle = host.querySelector<HTMLButtonElement>('.reader-roster-heading button')!
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  toggle.click()
  const query = host.querySelector<HTMLInputElement>('[aria-label="Search CRM contacts"]')!
  expect(document.activeElement).toBe(query)
  query.value = 'Example'
  query.dispatchEvent(new Event('input'))
  await vi.waitFor(() => expect(host.querySelector('[aria-label="Link Grace Example"]')).toBeTruthy())
  expect(host.querySelector('[aria-label="Link Ada Example"]')).toBeNull()
  query.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(document.activeElement).toBe(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
})

it('puts Enrich first on a saved person, runs once, and restores it after a failed lookup', async () => {
  const host = document.createElement('div'), actions = document.createElement('div')
  const open = document.createElement('button')
  open.textContent = 'Open contact'
  actions.append(open)
  document.body.append(actions, host)
  const model = { record: { id: 'ada', fullName: 'Ada' }, groups: [], memberships: [], affiliations: [], connections: [], fields: [], history: [], notes: [], interactions: [], tasks: [] }
  let fail!: (error: Error) => void
  const request = vi.fn(async (payload: Record<string, unknown>) => {
    if (payload.action === 'enrich') return new Promise<typeof model>((_, reject) => { fail = reject })
    return model
  })
  dispose = mountOrganizationEditor(host, { actionHost: actions, request, personLink() {}, companyLink() {}, onChange() {}, entityType: 'person' })
  await settle()
  const enrich = actions.firstElementChild as HTMLButtonElement
  expect(enrich.textContent).toBe('Enrich')
  host.querySelector<HTMLButtonElement>('button[aria-label="Notes"]')!.click()
  enrich.click(); enrich.click()
  expect(enrich.disabled).toBe(true)
  expect(enrich.textContent).toBe('Enriching…')
  expect(request.mock.calls.filter(([fields]) => fields.action === 'enrich')).toHaveLength(1)
  fail(Error('Source unavailable'))
  await settle()
  expect(host.textContent).toContain('Source unavailable')
  expect(enrich.disabled).toBe(false)
  expect(enrich.textContent).toBe('Enrich')
  dispose()
  dispose = undefined
  expect(actions.children).toHaveLength(1)
})

it('can inspect a suggested school and dismiss it from the person editor, keeping an open field edit', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const clue = { id: 'lead', organization: 'Columbia SEAS', sourceLabel: 'Saved headline', excerpt: 'Student at Columbia SEAS' }
  const initial = { record: {id: 'person', revision: 8}, affiliations: [], connections: [], groups: [], memberships: [], fields: [], interactions: [], notes: [], tasks: [], history: [], educationSuggestions: [clue] }
  const request = vi.fn(async (input: Record<string, unknown>) => input.action ? { ...initial, educationSuggestions: [] } : initial)
  dispose = mountOrganizationEditor(host, { request, personLink() {}, companyLink() {}, onChange() {}, entityType: 'person' })
  await settle()
  const review = host.querySelector('.crm-school-review')!
  expect(review.querySelector('blockquote')?.textContent).toBe(clue.excerpt)
  const dismiss = [...review.querySelectorAll('button')].find(b => b.textContent === 'Dismiss')!
  host.querySelector<HTMLButtonElement>('[aria-label="Add school"]')!.click()
  dismiss.click()
  expect(request).toHaveBeenCalledTimes(1)
  expect(host.querySelector('.reader-inline-form input')).toBe(document.activeElement)
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  dismiss.click(); await settle()
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'review-education', revision: 8, suggestionId: clue.id, decision: 'dismiss' }))
  expect(host.querySelector('.crm-school-review')).toBeNull()
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Add school')
})
