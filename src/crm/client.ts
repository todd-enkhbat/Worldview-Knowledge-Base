import { useEffect, useRef, useState } from 'react'
import { getStore, getWorldGeneration, isRepoReady, subscribeRepo, useRepoStatus } from '../data/repo.ts'
import { canonicalJson, hashText } from '../data/hash.ts'
import type { CrmBase, CrmCollection, CrmCollectionMap, CrmCommand, CrmCommandResult, CrmCompany, CrmField, CrmFieldValue, CrmGroup, CrmHistory, CrmInteraction, CrmMembership, CrmNote, CrmPerson, CrmRelationship, CrmTask } from './types.ts'

export interface CrmListResult<T = CrmBase> { revision: number; collection: CrmCollection; rows: T[]; total: number; nextOffset: number | null; lastInteractionAt?: Record<string, number> }
export interface CrmDetail<T = CrmPerson> { revision: number; collection: CrmCollection; record: T; canonicalId?: string; related: { educationSuggestions?: import('./types.ts').CrmEducationSuggestion[]; documents?: { id: string; title: string; updatedAt: number }[]; companies: CrmCompany[]; affiliationOrganizations?: CrmCompany[]; companyRoster?: import('./types.ts').CrmCompanyRoster; introductionPaths?: import('./types.ts').CrmIntroductionPath[]; memberships: CrmMembership[]; groups: CrmGroup[]; fields: CrmField[]; fieldValues: CrmFieldValue[]; notes: CrmNote[]; interactions: CrmInteraction[]; tasks: CrmTask[]; relationships: CrmRelationship[]; history: CrmHistory[] } }
export interface CrmStatus { available: boolean; workspaceFingerprint?: string; lastBrowserSave?: { id: string; kind: 'person' | 'company'; name: string } | null; revision: number; counts: Record<CrmCollection, { active: number; total: number }>; pendingCandidates: number; pendingProposals: number; dueTasks: number; cloudEnrichment: false; sendingEnabled: false }
export const crmMessage = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)
const CHANGED = 'worldview:crm-changed'
export function notifyCrmChanged() { window.dispatchEvent(new Event(CHANGED)) }
function workspaceScope() { return isRepoReady() ? { store: getStore(), generation: getWorldGeneration() } : null }
function assertScope(scope: ReturnType<typeof workspaceScope>) { if (!scope || !isRepoReady() || scope.store !== getStore() || scope.generation !== getWorldGeneration()) throw new Error('The workspace changed. Reopen People before continuing.') }
export async function crmGet<T>(path: string, options: { signal?: AbortSignal } = {}): Promise<T> {
  const scope = workspaceScope(); assertScope(scope)
  const response = await fetch(path.startsWith('/api/') ? path : `/api/crm/${path.replace(/^\//, '')}`, { credentials: 'same-origin', signal: options.signal, headers: { 'x-wv-client': 'people-workspace' } })
  const value = await response.json() as T & { error?: string }; assertScope(scope)
  if (!response.ok) throw new Error(value.error ?? 'People could not load. Your saved records are unchanged.')
  return value
}
export async function crmPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const scope = workspaceScope(); assertScope(scope)
  if (!useRepoStatus.getState().writer) throw new Error('Open the writer window to update this record.')
  const response = await fetch(`/api/crm/${path.replace(/^\//, '')}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-wv-client': 'people-workspace' }, body: JSON.stringify(body) })
  const value = await response.json() as T & { error?: string }; assertScope(scope)
  if (!response.ok) throw new Error(value.error || 'The company lookup could not finish. Try again.')
  return value
}
export interface OrganizationEnrichmentResult { id: string; name: string; status: 'updated' | 'unchanged' | 'unresolved' }
export async function enrichPersonOrganizations(personId: string, requestId: string, offset: number) {
  const scope = workspaceScope(); assertScope(scope)
  if (!useRepoStatus.getState().writer) throw new Error('Open the writer window to enrich organizations.')
  const response = await fetch(`/api/crm/people/${encodeURIComponent(personId)}/enrich-organizations`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-wv-client': 'people-workspace' },
    body: JSON.stringify({ requestId, offset }),
  })
  const page = await response.json() as { results: OrganizationEnrichmentResult[]; total: number; nextOffset: number | null; error?: string }
  assertScope(scope)
  if (!response.ok) throw new Error(page.error || 'Could not check these organizations.')
  notifyCrmChanged()
  return page
}
export class StaleCompanyMerge extends Error {
  readonly companies: CrmCompany[]
  constructor(message: string, companies: CrmCompany[]) {
    super(message)
    this.companies = companies
  }
}
interface RetryEntry { requestId: string; pending?: Promise<CrmCommandResult> }
const retries = new Map<string, RetryEntry>()
let retryScope: ReturnType<typeof workspaceScope> = null
const resetRetries = () => { retries.clear(); retryScope = null }
const unsubscribeRetries = subscribeRepo(change => { if (change.type === 'import' || change.type === 'wipe') resetRetries() })
import.meta.hot?.dispose(() => { unsubscribeRetries(); resetRetries() })
export async function crmCommand(input: Omit<CrmCommand, 'requestId'> & { requestId?: string }): Promise<CrmCommandResult> {
  const scope = workspaceScope(); assertScope(scope)
  if (!useRepoStatus.getState().writer) throw new Error('This window is read only. Edit People in the writing window.')
  if (!retryScope || retryScope.store !== scope!.store || retryScope.generation !== scope!.generation) { resetRetries(); retryScope = scope }
  const key = input.requestId === undefined ? await hashText(canonicalJson(input)) : null
  assertScope(scope)
  if (!useRepoStatus.getState().writer) throw new Error('This window is read only. Edit People in the writing window.')
  let entry = key ? retries.get(key) : undefined
  if (entry?.pending) return entry.pending
  if (!entry) { if (key && retries.size >= 128) throw new Error('Several edits have uncertain results. Review the saved records before starting more edits.'); entry = { requestId: input.requestId ?? crypto.randomUUID() }; if (key) retries.set(key, entry) }
  const selected = entry
  const forget = () => { if (key && retries.get(key) === selected) retries.delete(key) }
  const pending = (async () => {
    let definiteRejection = false
    try {
      const response = await fetch('/api/crm/command', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-wv-client': 'people-workspace' }, body: JSON.stringify({ ...input, requestId: selected.requestId }) })
      definiteRejection = !response.ok && response.status < 500 && response.status !== 408
      const value = await response.json() as CrmCommandResult & { error?: string; code?: string; companies?: CrmCompany[] }; assertScope(scope)
      if (response.status === 409 && value.code === 'stale_company_merge' && Array.isArray(value.companies)) {
        throw new StaleCompanyMerge(value.error ?? 'Review the updated companies.', value.companies)
      }
      if (!response.ok) throw new Error(value.error ?? 'This edit could not be saved. Your input is still here.')
      if (!value || value.ok !== true || typeof value.revision !== 'number') throw new Error('The save receipt was incomplete. Retry this same edit to check its saved result.')
      forget(); notifyCrmChanged(); return value
    } catch (cause) { if (definiteRejection) forget(); throw cause }
    finally { selected.pending = undefined }
  })()
  selected.pending = pending
  return pending
}
export function useCrmQuery<T>(
  path: string | null,
  initial: T,
  load: (path: string, options: { signal?: AbortSignal }) => Promise<T> = crmGet,
  continuityKey: string | null = path,
) {
  const scope = workspaceScope()
  const [state, setState] = useState({ path, dataPath: null as string | null, continuityKey, scope, data: initial, loading: !!path, error: '' }), [epoch, setEpoch] = useState(0)
  const serial = useRef(0), initialRef = useRef(initial); initialRef.current = initial
  // Only person detail responses contain writing backlinks. An editor
  // autosave should leave the active roster, filters and scroll position alone.
  const includesWriting = !!path?.startsWith('people/')
  useEffect(() => {
    const changed = () => setEpoch(value => value + 1)
    window.addEventListener(CHANGED, changed)
    const unsubscribe = subscribeRepo(change => {
      if (change.type === 'import' || change.type === 'wipe') changed()
      if (change.type === 'kv' && (change.keys.includes('crm.v1') || (includesWriting && change.keys.includes('writing.v1')))) changed()
    })
    return () => { window.removeEventListener(CHANGED, changed); unsubscribe() }
  }, [includesWriting])
  useEffect(() => {
    if (!path) return
    const id = ++serial.current, controller = new AbortController(), queryScope = workspaceScope()
    setState((old) => {
      const retain = old.continuityKey === continuityKey && old.scope?.store === queryScope?.store && old.scope?.generation === queryScope?.generation
      return { path, dataPath: retain ? old.dataPath : null, continuityKey, scope: queryScope, data: retain ? old.data : initialRef.current, loading: true, error: '' }
    })
    void load(path, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted && serial.current === id) setState({ path, dataPath: path, continuityKey, scope: queryScope, data, loading: false, error: '' }) }).catch((cause) => { if (!controller.signal.aborted && serial.current === id) setState({ path, dataPath: null, continuityKey, scope: queryScope, data: initialRef.current, loading: false, error: crmMessage(cause) }) })
    return () => { controller.abort() }
  }, [path, epoch, load, continuityKey])
  const sameScope = state.continuityKey === continuityKey && state.scope?.store === scope?.store && state.scope?.generation === scope?.generation
  const current = sameScope && state.path === path
  return { data: sameScope ? state.data : initial, showingPreviousResults: sameScope && state.dataPath !== null && state.dataPath !== path, loading: current ? state.loading : !!path, error: current ? state.error : '', refresh: () => setEpoch((value) => value + 1) }
}
export const emptyCrmPage = <T,>(collection: CrmCollection): CrmListResult<T> => ({ revision: 0, collection, rows: [], total: 0, nextOffset: null })
export function useCrmList<K extends CrmCollection>(collection: K, params: Record<string, string | number | undefined> = {}, continuous = false) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]))
  const path = `${collection}?${query}`
  // Only the text query may reuse the preceding table. Changing the group, filter,
  // sort, paging mode or workspace must immediately remove the previous rows.
  if (continuous) query.delete('q')
  const continuityKey = continuous ? `table/${collection}?${query}` : path
  return useCrmQuery<CrmListResult<CrmCollectionMap[K]>>(path, emptyCrmPage<CrmCollectionMap[K]>(collection), continuous ? crmScrollableList : crmGet, continuityKey)
}
/** Read every matching page for a continuous, virtualized table, retaining activity metadata. */
export async function crmScrollableList<T>(path: string, options: { signal?: AbortSignal } = {}): Promise<CrmListResult<T>> {
  const [collection, search = ''] = path.split('?'), query = new URLSearchParams(search)
  query.set('limit', '500'); query.set('offset', '0')
  let result: CrmListResult<T> | null = null
  const offsets = new Set<number>()
  for (;;) {
    const page = await crmGet<CrmListResult<T>>(`${collection}?${query}`, options)
    if (!result) result = { ...page, rows: [...page.rows], lastInteractionAt: { ...page.lastInteractionAt } }
    else {
      if (page.revision !== result.revision) throw new Error('Contacts changed while loading. Refresh this view to load the latest list.')
      result.rows.push(...page.rows); Object.assign(result.lastInteractionAt!, page.lastInteractionAt)
    }
    if (page.nextOffset === null) return { ...result, nextOffset: null }
    if (offsets.has(page.nextOffset) || page.nextOffset <= Number(query.get('offset'))) throw new Error('Could not load the next contacts. Refresh this view to retry.')
    offsets.add(page.nextOffset); query.set('offset', String(page.nextOffset))
  }
}

/** Paged metadata only; originals and raw provider payloads stay on the server. */
export async function crmAll<K extends CrmCollection>(collection: K, signal?: AbortSignal, params: Record<string, string> = {}): Promise<CrmCollectionMap[K][]> {
  const rows: CrmCollectionMap[K][] = []; let offset: number | null = 0
  do { const query = new URLSearchParams({ ...params, limit: '500', offset: String(offset) }), page: CrmListResult<CrmCollectionMap[K]> = await crmGet(`${collection}?${query}`, { signal }); rows.push(...page.rows); offset = page.nextOffset } while (offset !== null)
  return rows
}
export const personName = (person: Pick<CrmPerson, 'fullName' | 'firstName' | 'lastName' | 'emails'>) => person.fullName || [person.firstName, person.lastName].filter(Boolean).join(' ') || person.emails[0] || 'Unnamed contact'
export function downloadCrm(name: string, value: unknown, mime = 'application/json') { const url = URL.createObjectURL(new Blob([typeof value === 'string' ? value : JSON.stringify(value, null, 2)], { type: mime })); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000) }
