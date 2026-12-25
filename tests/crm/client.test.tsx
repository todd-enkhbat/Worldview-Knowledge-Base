// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { crmCommand, crmScrollableList, useCrmList, useCrmQuery } from '../../src/crm/client.ts'
const scope = vi.hoisted(() => ({ store: {}, generation: 1, ready: true, writer: true, listeners: new Set<(change: { type: string }) => void>() }))
vi.mock('../../src/data/repo.ts', () => ({ isRepoReady: () => scope.ready, getStore: () => scope.store, getWorldGeneration: () => scope.generation, subscribeRepo: (listener: (change: { type: string }) => void) => { scope.listeners.add(listener); return () => scope.listeners.delete(listener) }, useRepoStatus: { getState: () => ({ writer: scope.writer }) } }))
const fetcher = vi.fn<typeof fetch>(), result = (revision = 1) => ({ ok: true, operation: 'create', revision }), response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status }), input = { operation: 'create', collection: 'people' as const, record: { fullName: 'Ada' } }
let root: Root | undefined, host: HTMLDivElement | undefined
beforeEach(() => { scope.generation++; scope.store = {}; scope.ready = true; scope.writer = true; for (const listener of scope.listeners) listener({ type: 'import' }); fetcher.mockReset(); vi.stubGlobal('fetch', fetcher); vi.stubGlobal('crypto', webcrypto) })
afterEach(async () => { if (root) await act(async () => root!.unmount()); host?.remove(); root = undefined; host = undefined; vi.unstubAllGlobals() })
const requestIds = () => fetcher.mock.calls.map(([, init]) => JSON.parse(String(init!.body)).requestId as string)
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('scoped CRM command retry identity', () => {
  it('reuses the request receipt after a lost committed response and does not create twice', async () => {
    const receipts = new Map<string, unknown>(); let committed = 0, lost = true
    fetcher.mockImplementation(async (_url, init) => { const command = JSON.parse(String(init!.body)); if (!receipts.has(command.requestId)) { committed++; receipts.set(command.requestId, result()) } if (lost) { lost = false; throw new TypeError('Response lost after commit') } return response(receipts.get(command.requestId)) })
    await expect(crmCommand(input)).rejects.toThrow('Response lost')
    await expect(crmCommand(input)).resolves.toMatchObject({ ok: true })
    expect(new Set(requestIds()).size).toBe(1); expect(committed).toBe(1)
  })
  it('coalesces concurrent identical command flights', async () => {
    let finish!: (response: Response) => void
    fetcher.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const first = crmCommand(input), second = crmCommand(input)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    finish(response(result())); await Promise.all([first, second]); expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it.each([503, 408])('retains a retry identity after an uncertain HTTP %s', async status => {
    fetcher.mockResolvedValueOnce(response({ error: 'Uncertain server result' }, status)).mockResolvedValueOnce(response(result()))
    await expect(crmCommand(input)).rejects.toThrow('Uncertain'); await crmCommand(input)
    expect(requestIds()[0]).toBe(requestIds()[1])
  })
  it('retains a retry identity after malformed successful JSON but releases definite rejections', async () => {
    fetcher.mockResolvedValueOnce(new Response('broken-json', { status: 200 })).mockResolvedValueOnce(response(result())).mockResolvedValueOnce(response({ error: 'Invalid input' }, 400)).mockResolvedValueOnce(response(result()))
    await expect(crmCommand(input)).rejects.toThrow(); await crmCommand(input)
    await expect(crmCommand(input)).rejects.toThrow('Invalid input'); await crmCommand(input)
    const ids = requestIds(); expect(ids[0]).toBe(ids[1]); expect(ids[2]).not.toBe(ids[3])
  })
  it('uses fresh identities for later successful actions and preserves explicit caller identities', async () => {
    fetcher.mockImplementation(async () => response(result()))
    await crmCommand(input); await crmCommand(input); expect(requestIds()[0]).not.toBe(requestIds()[1])
    await crmCommand({ ...input, requestId: 'caller-stable-id' }); expect(requestIds().at(-1)).toBe('caller-stable-id')
  })
  it('clears uncertain identities on workspace replacement and refuses stale/read-only writes', async () => {
    fetcher.mockRejectedValueOnce(new TypeError('Uncertain')).mockResolvedValueOnce(response(result()))
    await expect(crmCommand(input)).rejects.toThrow('Uncertain'); scope.generation++; for (const listener of scope.listeners) listener({ type: 'wipe' }); await crmCommand(input)
    expect(requestIds()[0]).not.toBe(requestIds()[1]); scope.writer = false; await expect(crmCommand(input)).rejects.toThrow('read only'); expect(fetcher).toHaveBeenCalledTimes(2)
  })
})

it('never shows or edits the previous record while the query path changes', async () => {
  let next!: (response: Response) => void
  fetcher.mockResolvedValueOnce(response({ name: 'First person' })).mockImplementationOnce(() => new Promise(resolve => { next = resolve }))
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  function View({ path }: { path: string }) { const query = useCrmQuery<{ name: string } | null>(path, null); return <output>{query.data?.name ?? 'Waiting'}</output> }
  await act(async () => root!.render(<View path="people/first" />)); expect(host.textContent).toBe('First person')
  await act(async () => root!.render(<View path="people/second" />)); expect(host.textContent).toBe('Waiting')
  await act(async () => next(response({ name: 'Second person' }))); expect(host.textContent).toBe('Second person')
})


it('retains inert search results only within the same continuous roster and workspace', async () => {
  const pending: Array<(value: Response) => void> = []
  const page = (id: string) => response({ revision: 1, collection: 'people', rows: [{ id }], total: 1, nextOffset: null })
  fetcher.mockResolvedValueOnce(page('original')).mockImplementation(() => new Promise(resolve => pending.push(resolve)))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  function Table({ group, term }: { group: string; term: string }) {
    const query = useCrmList('people', { groupId: group, q: term }, true)
    return <output aria-busy={query.loading}>{query.data.rows.map(row => row.id).join(',')}</output>
  }
  const render = async (group: string, term: string) => act(async () => root!.render(<Table group={group} term={term} />))
  await render('group-a', '')
  await render('group-a', 'new')
  expect(host.textContent).toBe('original')
  expect(host.querySelector('output')?.getAttribute('aria-busy')).toBe('true')
  await render('group-b', 'new')
  expect(host.textContent).toBe('')
  await act(async () => pending.shift()!(page('obsolete')))
  expect(host.textContent).toBe('')
  await act(async () => pending.shift()!(page('new-group-record')))
  expect(host.textContent).toBe('new-group-record')
  scope.generation++
  await render('group-b', 'again')
  expect(host.textContent).toBe('')
})

it('loads all table pages with filters and per-record activity intact', async () => {
  fetcher.mockResolvedValueOnce(response({ revision: 1, collection: 'companies', rows: [{ id: 'a' }], total: 2, nextOffset: 1, lastInteractionAt: { a: 100 } })).mockResolvedValueOnce(response({ revision: 1, collection: 'companies', rows: [{ id: 'b' }], total: 2, nextOffset: null, lastInteractionAt: { b: 200 } }))
  const result = await crmScrollableList('companies?groupId=space&q=orbit&includeActivity=1')
  expect(result).toMatchObject({ rows: [{ id: 'a' }, { id: 'b' }], total: 2, nextOffset: null, lastInteractionAt: { a: 100, b: 200 } })
  const second = new URL(String(fetcher.mock.calls[1][0]), 'https://worldview.test')
  expect(Object.fromEntries(second.searchParams)).toMatchObject({ groupId: 'space', q: 'orbit', offset: '1', includeActivity: '1' })
})
it('never combines table pages from different CRM revisions', async () => {
  fetcher.mockResolvedValueOnce(response({ revision: 1, collection: 'companies', rows: [{ id: 'a' }], total: 2, nextOffset: 1 })).mockResolvedValueOnce(response({ revision: 2, collection: 'companies', rows: [{ id: 'b' }], total: 2, nextOffset: null }))
  await expect(crmScrollableList('companies')).rejects.toThrow('Contacts changed')
})

it('refreshes writing backlinks on autosave without refetching the roster', async () => {
  const load = vi.fn(async (path: string) => path)
  function Queries() {
    useCrmQuery('people?limit=100', '', load)
    useCrmQuery('people/ada', '', load)
    return null
  }
  host = document.createElement('div')
  root = createRoot(host)
  await act(async () => root!.render(<Queries />))
  expect(load).toHaveBeenCalledTimes(2)
  load.mockClear()
  const writing = { type: 'kv', keys: ['writing.v1'] }
  await act(async () => { for (const listener of scope.listeners) listener(writing) })
  expect(load.mock.calls.map(([path]) => path)).toEqual(['people/ada'])
})
