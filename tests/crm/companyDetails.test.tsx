// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CompanyDetails } from '../../src/crm/CompanyDetails.tsx'
import { createCrmRecord } from '../../src/crm/model.ts'
const mocks = vi.hoisted(() => ({ command: vi.fn() }))
vi.mock('../../src/crm/client.ts', () => ({ crmCommand: mocks.command, crmMessage: (error: Error) => error.message }))
vi.mock('../../src/crm/WebsiteEnrichment.tsx', () => ({ WebsiteEnrichment: ({toolbarStart}: {toolbarStart?: ReactNode}) => <>{toolbarStart}<button>Enrich</button></> }))
vi.mock('../../src/crm/socialProfiles.tsx', () => ({ safeProfileUrl: (url: string) => url }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root, host: HTMLDivElement
const changed = vi.fn()
const company = createCrmRecord('companies', { id: 'northwood', name: 'Northwood', domain: 'northwoodspace.io', emails: ['contact@northwoodspace.io'], phones: ['legacy phone'], urls: ['northwoodspace.io'], description: 'Space communications.' }, 1)
beforeEach(() => { mocks.command.mockReset().mockResolvedValue({}); changed.mockClear(); host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(async () => { await act(async () => root.unmount()); host.remove() })
async function render(record = company) { await act(async () => root.render(<CompanyDetails company={record} groups={[]} disabled={false} onChanged={changed} />)) }
async function click(label: string) { await act(async () => { [...host.querySelectorAll('button')].find(button => button.textContent === label)!.click() }) }
async function name(value: string) { const input = host.querySelector<HTMLInputElement>('input')!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) }) }
it('starts as a readable profile, allows cancelling, and uses the latest record when editing again', async () => {
  await render()
  expect(host.querySelector('form')).toBeNull()
  expect(host.querySelector('a[href="mailto:contact%40northwoodspace.io"]')).toBeTruthy()
  await click('Edit details'); await name('Draft'); await click('Cancel')
  expect(mocks.command).not.toHaveBeenCalled()
  await render({ ...company, name: 'Northwood Space', revision: 2 }); await click('Edit details')
  expect(host.querySelector('input')!.value).toBe('Northwood Space')
  expect(host.textContent).not.toContain('company was updated')
})
it('preserves an unsaved draft on concurrent updates and prevents overwriting the newer record', async () => {
  await render(); await click('Edit details'); await name('My draft')
  await render({ ...company, name: 'New server name', revision: 2 })
  expect(host.querySelector('input')!.value).toBe('My draft')
  expect(host.textContent).toContain('Your edits are still here')
  expect([...host.querySelectorAll('button')].find(button => button.textContent === 'Save changes')!.disabled).toBe(true)
  expect(mocks.command).not.toHaveBeenCalled()
  await click('Load latest details')
  expect(host.querySelector('input')!.value).toBe('New server name')
})
it('retains drafts after a failed save and allows unrelated edits without rewriting imported phone data', async () => {
  mocks.command.mockRejectedValueOnce(new Error('Offline'))
  await render(); await click('Edit details'); await name('Updated name')
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  expect(host.querySelector('input')!.value).toBe('Updated name')
  expect(host.textContent).toContain('Offline')
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  expect(mocks.command.mock.calls[1][0]).toMatchObject({ expectedRecordRevision: company.revision, patch: { name: 'Updated name' } })
  expect(mocks.command.mock.calls[1][0].patch).not.toHaveProperty('phones')
  expect(host.querySelector('form')).toBeNull()
  expect(changed).toHaveBeenCalledOnce()
})
