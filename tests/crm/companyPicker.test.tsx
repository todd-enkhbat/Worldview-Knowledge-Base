// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CompanyPicker } from '../../src/crm/CompanyPicker.tsx'
const mocks = vi.hoisted(() => ({ get: vi.fn(), select: vi.fn() }))
vi.mock('../../src/crm/client.ts', () => ({ crmGet: mocks.get }))
vi.mock('../../src/crm/CrmControls.tsx', () => ({ CrmAvatar: () => <span>Saved logo</span> }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let host: HTMLDivElement, root: Root
const company = { id: 'core', name: 'Core Automation', domain: 'coreauto.com', website: 'https://coreauto.com', logoUrl: 'https://coreauto.com/favicon.ico', source: 'CRM' }
function Harness() { const [value, setValue] = useState(''); return <CompanyPicker value={value} onChange={setValue} onSelect={row => { mocks.select(row); setValue(row.name) }} /> }
beforeEach(async () => { vi.useFakeTimers(); mocks.get.mockReset().mockResolvedValue({ suggestions: [company] }); mocks.select.mockClear(); host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => root.render(<Harness />)) })
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers() })
async function type(value: string) { await act(async () => { const input = host.querySelector('input')!; input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) }) }
it('offers recognizable saved companies and selects one with the keyboard without submitting the form', async () => {
  await type('coreauto')
  expect(host.querySelector('[role="option"]')?.textContent).toContain('coreauto.com · In your CRM')
  await act(async () => { const input = host.querySelector('input')!; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); })
  await act(async () => host.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(mocks.select).toHaveBeenCalledWith(company)
  expect(host.querySelector('input')!.value).toBe('Core Automation')
  expect(host.querySelector('[role="listbox"]')).toBeNull()
})
it('ignores outdated results and keeps saved matches when online lookup stalls', async () => {
  let old!: (value: unknown) => void
  mocks.get.mockImplementationOnce(() => new Promise(resolve => { old = resolve }))
  await type('old'); await type('coreauto')
  await act(async () => old({ suggestions: [{ ...company, name: 'Old Company' }] }))
  expect(host.textContent).not.toContain('Old Company')
  mocks.get.mockImplementation(() => new Promise(() => {}))
  await act(async () => vi.advanceTimersByTimeAsync(9100))
  expect(host.textContent).toContain('Core Automation')
  expect(host.textContent).toContain('too long')
})

it('does not show a timeout after a successful online search', async () => {
  await type('coreauto')
  await act(async () => vi.advanceTimersByTimeAsync(10000))
  expect(host.textContent).toContain('Core Automation')
  expect(host.textContent).not.toContain('too long')
})
