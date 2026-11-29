// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CrmDeleteButton } from '../../src/crm/CrmDeleteButton.tsx'
import { CrmTrash } from '../../src/crm/CrmTrash.tsx'
import { createCrmRecord } from '../../src/crm/model.ts'
const mocks = vi.hoisted(() => ({ command: vi.fn(), refresh: vi.fn(), list: vi.fn(), deleted: vi.fn() }))
vi.mock('../../src/crm/client.ts', () => ({ crmCommand: mocks.command, crmMessage: (error: Error) => error.message, useCrmList: mocks.list }))
vi.mock('../../src/data/repo.ts', () => ({ useRepoStatus: (select: (state: { writer: boolean }) => unknown) => select({ writer: true }) }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let host: HTMLDivElement, root: Root
const company = createCrmRecord('companies', { id: 'core', name: 'Core Automation' }, 100)
beforeEach(() => { mocks.command.mockReset().mockResolvedValue({ ok: true, record: { ...company, archivedAt: 200, revision: 2 } }); mocks.deleted.mockClear(); mocks.refresh.mockClear(); mocks.list.mockReset().mockImplementation((collection: string) => ({ data: { rows: [createCrmRecord(collection === 'companies' ? 'companies' : 'people', { id: 'trashed', name: 'Saved company', fullName: 'Saved person', archivedAt: 200 }, 100)], total: 1, nextOffset: null }, loading: false, error: '', refresh: mocks.refresh })); host = document.createElement('div'); document.body.append(host); root = createRoot(host); HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }; HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') } })
afterEach(async () => { await act(async () => root.unmount()); host.remove() })
async function click(label: string) { await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent?.trim() === label)!.click()) }
async function openMenu(label: string) { await act(async () => host.querySelector<HTMLButtonElement>(`[aria-label="${label} actions"]`)!.click()) }
it('deletes ordinary companies immediately and supports Undo using the deletion receipt', async () => {
  await act(async () => root.render(<CrmDeleteButton collection="companies" record={company} label="Delete company" onDeleted={mocks.deleted} />))
  await openMenu('Delete company'); expect(mocks.command).not.toHaveBeenCalled(); await click('Delete company')
  expect(host.querySelector('dialog')).toBeNull()
  expect(mocks.command).toHaveBeenCalledWith({ operation: 'archive', collection: 'companies', id: 'core', expectedRecordRevision: 1 })
  expect(mocks.deleted).toHaveBeenCalledTimes(1)
  await click('Undo')
  expect(mocks.command).toHaveBeenLastCalledWith({ operation: 'restore', collection: 'companies', id: 'core', expectedRecordRevision: 2 })
})
it('reviews important records and never deletes on cancellation', async () => {
  await act(async () => root.render(<CrmDeleteButton collection="companies" record={company} important label="Delete company" />))
  await openMenu('Delete company'); await click('Delete company'); expect(host.querySelector('dialog')).not.toBeNull(); expect(mocks.command).not.toHaveBeenCalled()
  await click('Cancel'); expect(mocks.command).not.toHaveBeenCalled()
  await openMenu('Delete company'); await click('Delete company'); await click('Move to Trash'); expect(mocks.command).toHaveBeenCalledTimes(1)
})
it('keeps failed deletes actionable and prevents edits in a read-only window', async () => {
  mocks.command.mockRejectedValueOnce(new Error('This company changed. Reload it.'))
  await act(async () => root.render(<CrmDeleteButton collection="companies" record={company} label="Delete company" />))
  await openMenu('Delete company'); await click('Delete company'); expect(host.querySelector('[role="alert"]')?.textContent).toContain('Reload')
  await act(async () => root.render(<CrmDeleteButton collection="companies" record={company} label="Delete company" disabled />))
  expect(host.querySelector('button')!.disabled).toBe(true)
})
it('makes companies and activity recoverable from their own Trash categories', async () => {
  await act(async () => root.render(<CrmTrash />))
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Deleted record type"]')!
  expect([...select.options].map(option => option.value)).toEqual(expect.arrayContaining(['people', 'companies', 'notes', 'interactions', 'tasks']))
  await act(async () => { select.value = 'companies'; select.dispatchEvent(new Event('change', { bubbles: true })) })
  expect(mocks.list).toHaveBeenLastCalledWith('companies', expect.objectContaining({ archived: 'true' }))
  await click('Restore')
  expect(mocks.command).toHaveBeenLastCalledWith(expect.objectContaining({ operation: 'restore', collection: 'companies', id: 'trashed' }))
})
