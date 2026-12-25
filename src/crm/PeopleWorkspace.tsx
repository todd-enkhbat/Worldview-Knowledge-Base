import {CrmMentionPassages} from './CrmMentionPassages.tsx'
import { MergeSuggestions } from './MergeSuggestions.tsx'
import { Loading as Skeleton } from '../ui/Loading.tsx'
import { Button } from '../ui/Controls.tsx'
import { ActionMenu } from '../ui/ActionMenu.tsx'
import { CompanyPortraitEditor } from './CompanyPortraitEditor.tsx'
import { CompanyDetails } from './CompanyDetails.tsx'
import { safeProfileUrl } from './socialProfiles.tsx'
import { CrmDeleteButton } from './CrmDeleteButton.tsx'
import { CrmTrash } from './CrmTrash.tsx'
import { CrmRichText, CrmRichTextView } from './CrmRichText.tsx'
import { CompanyActivity } from './CompanyActivity.tsx'
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { tableFeatures, useTable, type ColumnDef } from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDown, ArrowUp, ArrowUpRight, Buildings, CalendarBlank, CaretLeft, CaretRight, CheckSquare, Columns, DownloadSimple, Camera, EnvelopeSimple, FunnelSimple, GearSix, List, MagnifyingGlass, Plus, Scan, ShieldCheck, SlidersHorizontal, Trash, Users, X } from '@phosphor-icons/react'
import { getStore, getWorldGeneration, isRepoReady, subscribeRepo, useRepoStatus } from '../data/repo.ts'
import { useAuth } from '../data/auth.ts'
import { StaleCompanyMerge, crmAll, crmCommand, crmGet, crmMessage, downloadCrm, personName, useCrmList, useCrmQuery, type CrmDetail, type CrmStatus } from './client.ts'
import { CrmAvatar, CrmDialog, CrmEmpty } from './CrmControls.tsx'
import { countConditions, CrmFilters } from './CrmFilters.tsx'
import { CrmInlineCell } from './CrmInlineCell.tsx'
import { CrmTableZoom } from './CrmTableZoom.tsx'
import { CrmFieldManager } from './CrmFieldManager.tsx'
import { FollowUps as TaskWorkspace } from './FollowUps.tsx'
import { useRelationshipSync } from './useRelationshipSync.ts'
import { CrmConnections } from './CrmConnections.tsx'
import { GroupAppearanceDialog, GroupCover, GroupIdentity } from './GroupAppearance.tsx'
import { validGroupColor } from './groupAppearanceModel.ts'
import type { CrmBase, CrmCompany, CrmField, CrmFieldValue, CrmFilter, CrmGroup, CrmMembership, CrmObject, CrmPerson, CrmView } from './types.ts'
import { CrmContactGallery } from './CrmContactGallery.tsx'
import { CrmProfilePopulation } from './CrmProfilePopulation.tsx'
import { readCrmPresentation, writeCrmPresentation } from './presentation.ts'
import { PhotoCoveragePanel } from './PhotoCoveragePanel.tsx'
import { ProfileCapturePanel } from './ProfileCapturePanel.tsx'
import { ExistingRecordSuggestions } from './ExistingRecordSuggestions.tsx'
import { profileCapturePost } from './ProfileCaptureClient.ts'
import { WebsiteEnrichment } from './WebsiteEnrichment.tsx'
import { CompanyProfile, OrganizationMark } from './CompanyProfile.tsx'
import { CompanyPopulation } from './CompanyPopulation.tsx'
import './crm.css'
import './crmVisuals.css'
import './crmTable.css'

const PersonInspector = lazy(() => import('./PersonInspector.tsx'))
const PeoplePlaces = lazy(() => import('./PeoplePlaces.tsx'))
const PeopleNetwork = lazy(() => import('./PeopleNetwork.tsx'))
const CrmReview = lazy(() => import('./CrmReview.tsx'))
const CrmOutreach = lazy(() => import('./CrmOutreach.tsx'))
const features = tableFeatures({})
type Entity = CrmPerson | CrmCompany | CrmObject
type Collection = 'people' | 'companies' | 'objects'
type Area = 'people' | 'companies' | 'objects' | 'tasks' | 'calendar' | 'review' | 'suggestions' | 'outreach' | 'connections' | 'trash'
function requestedArea(hash: string): Area | null { if (!hash.startsWith('#/people')) return null; const params = new URLSearchParams(hash.split('?')[1] ?? ''), tab = params.get('tab'); if (tab && ['people','companies','objects','tasks','calendar','review','suggestions','outreach','connections','trash'].includes(tab)) return tab as Area; return params.has('connections') ? 'connections' : null }
const entityName = (row: Entity) => 'fullName' in row && typeof row.fullName === 'string' ? personName(row as CrmPerson) : String(row.name || 'Untitled')
const columnLabels: Record<string, string> = {
  name: 'Name', fullName: 'Name', companyIds: 'Company', jobTitle: 'Job title', emails: 'Email',
  lastInteractionAt: 'Last logged interaction', phones: 'Phone', urls: 'Links', location: 'Location',
  description: 'Description', domain: 'Domain', industry: 'Industry', objectType: 'Object type', groups: 'Groups', tags: 'Tags',
}
const columnWidths: Record<string, number> = { select: 34, name: 232, fullName: 232, emails: 184, companyIds: 184, lastInteractionAt: 172, domain: 158, description: 220, urls: 186, groups: 150, jobTitle: 170 }
const defaultColumns = (type: 'person' | 'company' | 'object') => type === 'company'
  ? ['name', 'domain', 'industry', 'lastInteractionAt', 'emails', 'urls', 'description', 'groups']
  : type === 'object' ? ['name', 'objectType', 'description', 'groups']
    : ['name', 'companyIds', 'jobTitle', 'emails', 'lastInteractionAt', 'urls', 'description', 'groups']

const mergeLinkLabels: Record<string, string> = { people: 'People', affiliations: 'Roles and affiliations', memberships: 'Group memberships', notes: 'Notes', tasks: 'Tasks', interactions: 'Interactions', fieldValues: 'Custom field values', relationships: 'Relationships', objects: 'Custom records' }
const interactionDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const typeFor = (collection: Collection) => collection === 'people' ? 'person' : collection === 'companies' ? 'company' : 'object'
const initialFilter: CrmFilter = { op: 'and', rules: [] }
function Loading() { return <Skeleton label="Opening your people workspace…" /> }

function RosterNameCell({ record, collection, portraitSize, disabled, onOpen }: {
  record: Entity; collection: Collection; portraitSize: number; disabled: boolean; onOpen: (row: Entity) => void
}) {
  const name = entityName(record)
  const deleteLabel = collection === 'companies' ? 'Delete company' : collection === 'people' ? 'Delete contact' : 'Delete record'
  return <div className="crm-person-cell-actions">
    <button type="button" className="crm-person-cell" title={name} onClick={() => onOpen(record)}>
      {collection === 'companies'
        ? <OrganizationMark allowRemote={false} company={record as CrmCompany} name={name} size={portraitSize} />
        : <CrmAvatar name={name} assetId={collection === 'people' ? (record as CrmPerson).avatarAssetId : null} size={portraitSize} />}
      <span>{name}</span>
    </button>
    <CrmDeleteButton key={record.id} collection={collection} record={record} label={deleteLabel} disabled={disabled} />
  </div>
}

export default function PeopleWorkspace({ hash }: { hash: string }) {
  const account = useAuth((state) => state.user?.id ?? 'local'), ready = useRepoStatus(state => state.ready), [epoch, setEpoch] = useState(0)
  useEffect(() => subscribeRepo(change => { if (change.type === 'wipe' || change.type === 'import') setEpoch(value => value + 1) }), [])
  return <PeopleSession key={`${account}:${ready}:${epoch}:${isRepoReady() ? getWorldGeneration() : 0}`} hash={hash} account={account} />
}
function PeopleSession({ hash, account }: { hash: string; account: string }) {
  const writer = useRepoStatus((state) => state.writer), local = isRepoReady() && getStore().info.kind === 'sqlite'
  useRelationshipSync(writer && local)
  const [area, setArea] = useState<Area>(() => requestedArea(hash) ?? 'people'), [groupId, setGroup] = useState(''), [layout, setLayout] = useState<'table' | 'gallery' | 'board' | 'network' | 'places'>('table'), [query, setQuery] = useState(''), [debouncedQuery, setDebouncedQuery] = useState(''), [offset, setOffset] = useState(0), [selected, setSelected] = useState<Entity | null>(null), [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [filter, setFilter] = useState<CrmFilter | null>(null), [filterDraft, setFilterDraft] = useState<CrmFilter>(initialFilter), [filterOpen, setFilterOpen] = useState(false), [columnsOpen, setColumnsOpen] = useState(false), [columns, setColumns] = useState(() => defaultColumns('person')), [sort, setSort] = useState<{ field: string; direction: 'asc' | 'desc' }[]>([{ field: 'fullName', direction: 'asc' }]), [viewId, setView] = useState(''), [viewName, setViewName] = useState(''), [saveView, setSaveView] = useState(false), [modal, setModal] = useState<'person' | 'company' | 'object' | 'group' | 'field' | 'organize' | null>(null), [fieldManager, setFieldManager] = useState(false), [appearanceOpen, setAppearanceOpen] = useState(false), [exportOpen, setExportOpen] = useState(false), [confirmArchive, setConfirmArchive] = useState(false), [bulkGroup, setBulkGroup] = useState(''), [navOpen, setNavOpen] = useState(false)
  const [metadata, setMetadata] = useState<{ groups: CrmGroup[]; companies: CrmCompany[]; memberships: CrmMembership[]; fields: CrmField[]; values: CrmFieldValue[]; views: CrmView[] }>({ groups: [], companies: [], memberships: [], fields: [], values: [], views: [] }), [photoCheck, setPhotoCheck] = useState(false), [populationOpen, setPopulationOpen] = useState(false), [companyPopulationOpen, setCompanyPopulationOpen] = useState(false), [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [mergeCompanies, setMergeCompanies] = useState<CrmCompany[]>([]), [mergeSurvivor, setMergeSurvivor] = useState(''), [mergeUndo, setMergeUndo] = useState('')
  const [mergeReview, setMergeReview] = useState<'initial' | 'updated' | 'unavailable'>('initial')
  const mergeReviewMessage = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (mergeReview !== 'initial') mergeReviewMessage.current?.focus() }, [mergeCompanies, mergeReview])
  const impactParams = new URLSearchParams()
  for (const company of mergeCompanies) if (company.id !== mergeSurvivor) impactParams.append('duplicate', company.id)
  const impact = useCrmQuery<{ counts: Record<string, number> } | null>(mergeReview !== 'unavailable' && mergeSurvivor && mergeCompanies.length > 1 ? 'company-merge-impact?' + impactParams : null, null)
  const [captureOpen, setCaptureOpen] = useState(() => new URLSearchParams(hash.split('?')[1] ?? '').has('capture')), [captureId, setCaptureId] = useState(() => new URLSearchParams(hash.split('?')[1] ?? '').get('capture') ?? ''), [captureUrl, setCaptureUrl] = useState('')
  const status = useCrmQuery<CrmStatus | null>(local ? 'status' : null, null)
  useEffect(() => { const id = new URLSearchParams(hash.split('?')[1] ?? '').get('capture'); if (id) { setCaptureId(id); setCaptureOpen(true) } }, [hash])
  const [mapCity, setMapCity] = useState('')
  const collectProfile = (url = '') => { setCaptureId(''); setCaptureUrl(url); setCaptureOpen(true) }
  const nativeCapture = window.worldviewDesktop?.openFloatingCapture
  async function captureProfile() {
    if (!nativeCapture) { collectProfile(); return }
    try {
      if (!await nativeCapture()) throw new Error('Floating capture could not open.')
    } catch (cause) {
      setError(crmMessage(cause) + ' Choose Review captures to paste a profile URL.')
    }
  }
  const closeCapture = () => { setCaptureOpen(false); setCaptureId(''); const params = new URLSearchParams(location.hash.split('?')[1] ?? ''); if (params.has('capture')) { params.delete('capture'); location.hash = '#/people' + (params.size ? '?' + params.toString() : '') } }
  const fingerprint = status.data?.workspaceFingerprint ?? '', presentationScope = fingerprint ? JSON.stringify([account, fingerprint]) : ''
  const [restoredScope, setRestoredScope] = useState('')
  useEffect(() => {
    if (!local || !fingerprint || restoredScope === presentationScope) return
    const saved = readCrmPresentation(account, fingerprint), requested = requestedArea(hash), nextArea = requested ?? saved?.area ?? 'people', nextType = nextArea === 'companies' ? 'company' : nextArea === 'objects' ? 'object' : 'person'
    setArea(nextArea); setGroup(requested ? '' : saved?.groupId ?? '')
    setLayout(requested && requested !== saved?.area ? 'table' : saved?.layout ?? 'table'); setQuery(saved?.query ?? ''); setDebouncedQuery(saved?.query ?? '')
    const matching = requested && saved?.area !== requested ? null : saved
    setFilter(matching?.filter ?? null); setFilterDraft(matching?.filter ?? initialFilter); setColumns(matching?.columns ?? defaultColumns(nextType))
    setSort(matching?.sort ?? [{ field: nextType === 'person' ? 'fullName' : 'name', direction: 'asc' }]); setView(matching?.viewId ?? '')
    setOffset(0); setSelected(null); setSelectedIds(new Set()); setFilterOpen(false); setColumnsOpen(false); setModal(null); setSaveView(false); setFieldManager(false); setAppearanceOpen(false); setPopulationOpen(false); setCompanyPopulationOpen(false); setPhotoCheck(false); setExportOpen(false); setConfirmArchive(false); setNotice(''); setError('')
    setRestoredScope(presentationScope)
  }, [account, fingerprint, hash, local, presentationScope, restoredScope])
  useEffect(() => {
    if (!fingerprint || restoredScope !== presentationScope) return
    writeCrmPresentation(account, fingerprint, { area, groupId, layout, query, filter, columns, sort, viewId })
  }, [account, fingerprint, presentationScope, restoredScope, area, groupId, layout, query, filter, columns, sort, viewId])
  useEffect(() => { const timer = setTimeout(() => { setDebouncedQuery(query); setOffset(0) }, query ? 110 : 0); return () => clearTimeout(timer) }, [query])
  const openAreaFromHash = useEffectEvent((requested: Area) => {
    if (requested !== area) {
      navigate(requested)
      setQuery('')
      setDebouncedQuery('')
      setLayout('table')
    } else {
      setGroup('')
      setOffset(0)
      setSelected(null)
    }
  })
  useEffect(() => {
    const requested = requestedArea(hash)
    if (requested && fingerprint && restoredScope === presentationScope) openAreaFromHash(requested)
  }, [hash, fingerprint, restoredScope, presentationScope])
  const browseAffiliation = useCallback((field: 'almaMater' | 'currentEmployers', value: string) => {
    const next: CrmFilter = { field, operator: 'eq', value }
    setGroup(''); setSelected(null); setSelectedIds(new Set()); setArea('people'); setLayout('table'); setView('')
    setFilter(next); setFilterDraft(next); setFilterOpen(false); setQuery(''); setDebouncedQuery(''); setOffset(0)
    setColumns(defaultColumns('person')); setSort([{ field: 'fullName', direction: 'asc' }])
  }, [])
  useEffect(() => {
    if (!fingerprint || restoredScope !== presentationScope || requestedArea(hash) !== 'people') return
    const params = new URLSearchParams(hash.split('?')[1])
    const school = params.get('school')?.trim(), employer = params.get('currentEmployer')?.trim()
    if (params.has('network')) { setLayout('network'); setGroup(''); setSelected(null) }
    else if (school) browseAffiliation('almaMater', school)
    else if (employer) browseAffiliation('currentEmployers', employer)
  }, [hash, fingerprint, restoredScope, presentationScope, browseAffiliation])

  useEffect(() => {
    if (!local) return
    const controller = new AbortController()
    void Promise.all([crmAll('groups', controller.signal), crmAll('companies', controller.signal), crmAll('memberships', controller.signal), crmAll('fields', controller.signal), crmAll('fieldValues', controller.signal), crmAll('views', controller.signal)]).then(([groups, companies, memberships, fields, values, views]) => { if (!controller.signal.aborted) setMetadata({ groups, companies, memberships, fields, values, views }) }).catch((cause) => { if (!controller.signal.aborted) setError(crmMessage(cause)) })
    return () => controller.abort()
  }, [local, status.data?.revision])
  useEffect(() => {
    if (!fingerprint || restoredScope !== presentationScope || !hash.startsWith('#/people')) return
    const params = new URLSearchParams(hash.split('?')[1] ?? '')
    const companyId = params.get('tab') === 'companies' ? params.get('company') : null
    const id = companyId || params.get('person')
    if (!id) return
    const controller = new AbortController()
    void crmGet<CrmDetail>(`${companyId ? 'companies' : 'people'}/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then(detail => { if (!controller.signal.aborted) setSelected(detail.record) })
      .catch(cause => { if (!controller.signal.aborted) setError(crmMessage(cause)) })
    return () => controller.abort()
  }, [hash, fingerprint, presentationScope, restoredScope])
  useEffect(() => { const key = (event: KeyboardEvent) => { const target = event.target; if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || !location.hash.startsWith('#/people') || document.querySelector('dialog[open]') || target instanceof HTMLElement && (target.isContentEditable || target.matches('input,textarea,select'))) return; const input = document.querySelector<HTMLInputElement>(layout === 'network' ? '[aria-label="Find someone on the map"]' : '[aria-label="Search contacts"]'); if (input) { event.preventDefault(); input.focus() } }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [layout])
  const group = metadata.groups.find((group) => group.id === groupId)
  const groupTypes = group ? [...new Set([group.entityType,...(Array.isArray(group.entityTypes) ? group.entityTypes.filter((value): value is 'person' | 'company' | 'object' => ['person','company','object'].includes(String(value))) : []),...metadata.memberships.filter((member)=>member.groupId===group.id).map((member)=>member.entityType),...metadata.fields.filter((field)=>field.groupId===group.id).map((field)=>field.entityType)])] : []
  const collection: Collection = area === 'companies' ? 'companies' : area === 'objects' ? 'objects' : 'people', entityType = typeFor(collection)
  const continuous = layout === 'table'
  const mainScroll = useRef<HTMLDivElement>(null)
  const removedContact = useRef<{ id: string; index: number } | null>(null)
  const bulkBar = useCallback((element: HTMLDivElement | null) => {
    const main = mainScroll.current
    if (!element || !main) return
    const measure = () => main.style.setProperty('--crm-bulk-height', element.offsetHeight + 'px')
    measure()
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    resize?.observe(element)
    return () => { resize?.disconnect(); main.style.removeProperty('--crm-bulk-height') }
  }, [])
  const [tableMargin, setTableMargin] = useState(0)
  const pageSize = layout === 'gallery' ? 48 : continuous ? 500 : 250
  const page = useCrmList(collection, { q: debouncedQuery, groupId: groupId || undefined, offset: continuous ? 0 : offset, limit: pageSize, archived: area === 'trash' ? 'true' : undefined, filter: filter ? JSON.stringify(filter) : undefined, sort: JSON.stringify(sort), includeActivity: layout === 'table' && collection !== 'objects' && columns.includes('lastInteractionAt') ? '1' : undefined }, continuous)
  const rosterTitle = filter && 'field' in filter && filter.operator === 'eq' && typeof filter.value === 'string'
    ? filter.field === 'almaMater' ? 'Studied at ' + filter.value : filter.field === 'currentEmployers' ? 'Working at ' + filter.value : '' : ''
  const fields = useMemo(() => metadata.fields.filter(field => field.groupId === groupId && field.entityType === entityType), [metadata.fields, groupId, entityType])
  const groupCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const member of metadata.memberships) counts.set(member.groupId, (counts.get(member.groupId) ?? 0) + 1)
    return counts
  }, [metadata.memberships])
  const fieldValues = useMemo(() => {
    const index = new Map<string, Map<string, CrmFieldValue>>()
    for (const item of metadata.values) {
      const byEntity = index.get(item.fieldId) ?? new Map<string, CrmFieldValue>()
      if (!byEntity.has(item.entityId)) byEntity.set(item.entityId, item)
      index.set(item.fieldId, byEntity)
    }
    return index
  }, [metadata.values])
  const rows = page.data.rows as Entity[], views = metadata.views.filter((view) => view.groupId === (groupId || null) && view.collection === collection)
  const pipelineField = fields.find((field) => field.id === metadata.views.find((view) => view.id === viewId)?.groupBy) ?? fields.find((field) => /single.?select|select/i.test(field.type) && field.options.length)
  // No per-row board work while scrolling the virtualized table.
  const board = useMemo(() => {
    const lanes = new Map<string, Entity[]>()
    if (layout !== 'board' || !pipelineField) return lanes
    const values = fieldValues.get(pipelineField.id)
    for (const row of rows) {
      const value = values?.get(row.id)?.value
      const lane = value === null || value === undefined || value === '' ? '' :
        pipelineField.options.find(option => option.id === value || option.label === value)?.id ?? '__original__'
      const cards = lanes.get(lane)
      if (cards) cards.push(row)
      else lanes.set(lane, [row])
    }
    return lanes
  }, [layout, pipelineField, fieldValues, rows])
  const pipelineStages: { id: string; label: string; original?: boolean }[] = [
    { id: '', label: 'Unassigned' },
    ...(pipelineField?.options.map(option => ({ id: option.id, label: option.label })) ?? []),
    ...(board.has('__original__') ? [{ id: '__original__', label: 'Original / unavailable stage', original: true }] : []),
  ]
  const actionPending = useRef(false)
  async function action(id: string, task: () => Promise<void>) {
    if (!writer || !local || busy || actionPending.current) return
    actionPending.current = true
    setBusy(id)
    setError('')
    setNotice('')
    try {
      await task()
    } catch (cause) {
      setError(crmMessage(cause))
    } finally {
      actionPending.current = false
      setBusy('')
    }
  }
  async function confirmCompanyMerge() {
    if (mergeReview === 'unavailable' || impact.loading || !impact.data || impact.error) return
    try {
      const result = await crmCommand({
        operation: 'merge', collection: 'companies', survivorId: mergeSurvivor,
        duplicateIds: mergeCompanies.filter(company => company.id !== mergeSurvivor).map(company => company.id),
        expectedRevisions: Object.fromEntries(mergeCompanies.map(company => [company.id, company.revision])),
      })
      setMergeUndo(result.historyId ?? '')
      setMergeCompanies([])
      setSelectedIds(new Set())
      setSelected(null)
      setNotice(`${mergeCompanies.length} companies merged into ${mergeCompanies.find(company => company.id === mergeSurvivor)?.name}.`)
    } catch (cause) {
      if (!(cause instanceof StaleCompanyMerge)) throw cause
      const latest = new Map(cause.companies.map(company => [company.id, company]))
      if (mergeCompanies.some(company => !latest.has(company.id))) {
        setMergeReview('unavailable')
        page.refresh()
      } else {
        setMergeCompanies(mergeCompanies.map(company => latest.get(company.id)!))
        setMergeReview('updated')
        impact.refresh()
      }
    }
  }
  function navigate(next: Area, nextGroup = '') { setColumns(defaultColumns(next === 'companies' ? 'company' : next === 'objects' ? 'object' : 'person')); setFilterOpen(false); setColumnsOpen(false); setFilterDraft(initialFilter); setArea(next); setGroup(nextGroup); setOffset(0); setSelectedIds(new Set()); setView(''); setFilter(null); setSort([{ field: next === 'companies' || next === 'objects' ? 'name' : 'fullName', direction: 'asc' }]); setSelected(null); setNavOpen(false); setAppearanceOpen(false); if (next !== 'people') setLayout('table') }
  function openPerson(person: CrmPerson) { setSelected(person) }
  function dismissToolbarDisclosure(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape' || !(event.target instanceof Element)) return
    const target = event.target.closest('[aria-controls="crm-filter-panel"], [aria-controls="crm-columns-panel"], #crm-filter-panel, #crm-columns-panel')
    const panel = target?.id || target?.getAttribute('aria-controls')
    if (!(panel === 'crm-filter-panel' && filterOpen || panel === 'crm-columns-panel' && columnsOpen)) return
    event.preventDefault()
    event.stopPropagation()
    setFilterOpen(false)
    setColumnsOpen(false)
    mainScroll.current?.querySelector<HTMLButtonElement>(`[aria-controls="${panel}"]`)?.focus()
  }

  function applyView(view: CrmView) { setView(view.id); setLayout(view.layout === 'list' ? 'table' : view.layout); setFilter(view.filter); setColumns(view.columns.length ? view.columns : defaultColumns(typeFor(view.collection))); setSort(view.sort); setOffset(0) }
  async function move(row: Entity, value: string) { if (!pipelineField) return; const previous = fieldValues.get(pipelineField.id)?.get(row.id); await crmCommand({ operation: 'pipeline_move', fieldId: pipelineField.id, entity: { type: entityType, id: row.id }, value: value || null, expectedRecordRevision: previous?.revision ?? 0 }) }
  async function bulkArchive() { for (const row of rows.filter((row) => selectedIds.has(row.id))) await crmCommand({ operation: area === 'trash' ? 'restore' : 'archive', collection, id: row.id, expectedRecordRevision: row.revision }); setSelectedIds(new Set()); setConfirmArchive(false); setNotice(area === 'trash' ? 'Selected contacts restored.' : 'Selected contacts moved to Trash.') }
  async function exportCsv() { const records = await crmAll(collection, undefined, { ...(groupId ? {groupId} : {}), ...(debouncedQuery ? {q:debouncedQuery} : {}), ...(filter ? {filter:JSON.stringify(filter)} : {}), sort:JSON.stringify(sort) }), customFields=metadata.fields.filter((field)=>field.groupId===groupId && field.entityType===entityType), headings=['Name','Email','Phone','Role','Company','Location','Groups','Tags','Description',...customFields.map((field)=>field.name)], cell=(value:unknown)=>{let text=String(value??'');if(/^[=+@-]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'}, output=[headings,...records.map((record)=>[entityName(record),((record.emails as string[])??[]).join('; '),((record.phones as string[])??[]).join('; '),record.jobTitle??'',((record.companyIds as string[])??[]).map((id)=>metadata.companies.find((company)=>company.id===id)?.name??id).join('; '),record.location??'',metadata.memberships.filter((member)=>member.entityId===record.id&&member.entityType===entityType).map((member)=>metadata.groups.find((group)=>group.id===member.groupId)?.name??member.groupId).join('; '),((record.tags as string[])??[]).join('; '),record.description??'',...customFields.map((field)=>{const value=fieldValues.get(field.id)?.get(record.id)?.value;return Array.isArray(value)?value.map((part)=>field.options.find((option)=>option.id===part)?.label??String(part)).join('; '):field.options.find((option)=>option.id===value)?.label??(value==null?'':String(value))})])].map((row)=>row.map(cell).join(',')).join('\r\n');downloadCrm('Worldview-contacts.csv', '\uFEFF'+output, 'text/csv;charset=utf-8');setExportOpen(false);setNotice(`${records.length.toLocaleString()} records exported from this view.`) }
  async function exportData() { const data = await crmGet('snapshot'); downloadCrm('Worldview-people.json', data); setNotice('CRM archive downloaded. It includes source records and history. Use Settings & backups for original files.') }
  const companiesById = useMemo(() => new Map(metadata.companies.map(company => [company.id, company])), [metadata.companies])
  const headers = useMemo(() => new Map(metadata.fields.map(field => [`field:${field.id}`, field.name])), [metadata.fields])
  const recordGroups = useMemo(() => {
    const names = new Map(metadata.groups.map(group => [group.id, group.name]))
    const records = new Map<string, string[]>()
    for (const member of metadata.memberships) {
      const name = names.get(member.groupId)
      if (!name || member.entityType !== entityType) continue
      const groups = records.get(member.entityId) ?? []
      if (groups.length < 2) { groups.push(name); records.set(member.entityId, groups) }
    }
    return records
  }, [metadata.groups, metadata.memberships, entityType])
  const resultsFromEarlierQuery = query !== debouncedQuery || page.showingPreviousResults
  const searchPending = query !== debouncedQuery || page.loading
  function closePerson(removedId?: string) {
    if (removedId) {
      const index = rows.findIndex(row => row.id === removedId)
      removedContact.current = { id: removedId, index }
    }
    setSelected(null)
    if (location.hash.includes('person=')) location.hash = '#/people'
  }
  useEffect(() => {
    const removed = removedContact.current
    if (!removed) return
    if (selected) { removedContact.current = null; return }
    if (searchPending || (!page.error && rows.some(row => row.id === removed.id))) return
    removedContact.current = null
    const main = mainScroll.current
    const focus = document.activeElement
    if (!main || main.closest('[hidden]') || (focus && focus !== document.body && focus.isConnected)) return
    // The old row can still be mounted and inert when the inspector closes.
    // Wait for the refreshed roster before choosing the row that took its place.
    const mounted = [...main.querySelectorAll<HTMLTableRowElement>('tr[data-entity-id]')]
    const neighbor = removed.index < 0 ? null : mounted.find(row => Number(row.getAttribute('aria-rowindex')) >= removed.index + 2) ?? mounted.at(-1)
    const target = neighbor?.querySelector<HTMLButtonElement>('.crm-person-cell')
      ?? main.querySelector<HTMLInputElement>('[aria-label="Search contacts"]')
    target?.focus({ preventScroll: true })
  }, [selected, searchPending, page.error, rows])
  const pendingCount = searchPending && !page.data.total
  const filterCount = countConditions(filter)
  const sortDirection = sort[0]?.direction === 'asc' ? 'Ascending' : sort[0]?.direction === 'desc' ? 'Descending' : ''
  const checkedRows = rows.filter(row => selectedIds.has(row.id)).length
  const [coarsePointer, setCoarsePointer] = useState(() => window.matchMedia?.('(pointer: coarse)').matches ?? false)
  useEffect(() => {
    const query = window.matchMedia?.('(pointer: coarse)')
    if (!query) return
    const update = () => setCoarsePointer(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const rowHeight = coarsePointer || group?.appearanceDensity === 'comfortable' ? 46 : 34
  const portraitSize = group?.appearanceDensity === 'comfortable' ? 26 : 21
  const tableColumns = useMemo<Array<ColumnDef<typeof features, Entity>>>(() => {
    const definitions: Array<ColumnDef<typeof features, Entity>> = [{ id: 'select' }]
    for (const key of columns) {
      if (key === 'name' || key === 'fullName') definitions.push({ id: key, header: 'Name' })
      else if (key === 'companyIds') definitions.push({ id: key, header: 'Company', cell: (info) => {
        const companies = ((info.row.original as CrmPerson).companyIds ?? []).flatMap(id => {
          const company = companiesById.get(id)
          return company ? [company] : []
        })
        const [first, ...others] = companies
        return first ? <div className="crm-company-cell" title={companies.map(company => company.name).join(', ')}>
          <a href={`#/people?tab=companies&company=${encodeURIComponent(first.id)}`} onClick={event => {
            if (!event.metaKey && !event.altKey && !event.shiftKey && !event.ctrlKey) { event.preventDefault(); setSelected(first) }
          }}><OrganizationMark name={first.name} company={first} allowRemote={false} size={17} /><span>{first.name}</span></a>
          {!!others.length && <small aria-label={`${others.length} more companies`}>+${others.length}</small>}
        </div> : <span className="crm-cell-empty">—</span>
      } })
      else if (key === 'lastInteractionAt') definitions.push({ id: key, header: columnLabels[key], cell: (info) => {
        const at = page.data.lastInteractionAt?.[info.row.original.id]
        if (typeof at !== 'number' || !Number.isFinite(at)) return <span className="crm-cell-empty">—</span>
        const label = interactionDate.format(at)
        return <time className="crm-activity-date" dateTime={new Date(at).toISOString()} title={label}>{label}</time>
      } })
      else if (key === 'groups') definitions.push({ id: key, header: 'Groups', cell: (info) => <span className="crm-table-tags">{recordGroups.get(info.row.original.id)?.map((name, index) => <span key={index}>{name}</span>)}</span> })
      else if (key.startsWith('field:')) { const field = metadata.fields.find((field) => field.id === key.slice(6)); if (field) definitions.push({ id: key, header: field.name, cell: (info) => <CrmInlineCell record={info.row.original} collection={collection} field={key} customField={field} customValue={fieldValues.get(field.id)?.get(info.row.original.id)} disabled={!writer || !!busy} /> }) }
      else definitions.push({ id: key, header: columnLabels[key] ?? key, cell: (info) => <CrmInlineCell record={info.row.original} collection={collection} field={key} disabled={!writer || !!busy} /> })
    }
    return definitions
  }, [columns, metadata, fieldValues, collection, writer, busy, companiesById, recordGroups, page.data.lastInteractionAt])
  const getItemKey = useCallback((index: number) => rows[index].id, [rows])
  const table = useTable({ features, columns: tableColumns, data: rows, getRowId: row => row.id }), scroll = useRef<HTMLDivElement>(null), virtual = useVirtualizer({ count: rows.length, getItemKey, getScrollElement: () => mainScroll.current, scrollMargin: tableMargin, estimateSize: () => rowHeight, overscan: 8, useFlushSync: false })
  useEffect(() => { virtual.measure() }, [virtual, rowHeight])
  useEffect(() => { mainScroll.current?.scrollTo({ top: 0 }); setSelectedIds(new Set()) }, [offset, collection, groupId, debouncedQuery, filter])
  useEffect(() => {
    const main = mainScroll.current, table = scroll.current
    if (!main || !table) return
    const measure = () => setTableMargin(table.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop + (table.querySelector('thead')?.getBoundingClientRect().height ?? 32))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(main); for (const child of main.children) if (child !== table) observer.observe(child)
    return () => observer.disconnect()
  }, [layout, groupId, collection, rows.length, coarsePointer])
  const tableWidth = tableColumns.reduce((sum, column) => sum + (coarsePointer && column.id === 'select' ? 46 : columnWidths[column.id ?? ''] ?? 140), 0)
  const widths = tableColumns.map(column => column.id === 'select' ? 'var(--crm-checkbox-column)' : `minmax(${columnWidths[column.id ?? ''] ?? 140}px, 1fr)`).join(' ')
  const pins = (column: string, index: number) => column === 'select' ? 'select' : index === 1 && ['name', 'fullName'].includes(column) ? 'name' : undefined
  const sortField = (column: string) => column === 'name' || column === 'fullName'
    ? collection === 'people' ? 'fullName' : 'name' : column === 'companyIds' ? 'companyNames' : column
  const changeSort = (field: string) => {
    setSort(previous => [{ field, direction: previous[0]?.field === field ? previous[0].direction === 'asc' ? 'desc' : 'asc' : field === 'lastInteractionAt' ? 'desc' : 'asc' }])
    setOffset(0)
    mainScroll.current?.scrollTo({ top: 0 })
  }
  const availableColumns = collection === 'people' ? ['name', 'companyIds', 'jobTitle', 'emails', 'lastInteractionAt', 'urls', 'phones', 'location', 'description', 'groups', 'tags']
    : collection === 'companies' ? ['name', 'domain', 'industry', 'emails', 'lastInteractionAt', 'urls', 'phones', 'location', 'description', 'groups', 'tags']
      : ['name', 'objectType', 'description', 'groups']
  const selectedPerson = selected && typeof selected.fullName === 'string' ? selected as CrmPerson : null
  const inspectorCollection = selected && typeof selected.domain === 'string' ? 'companies' : collection
  const recordArea = ['people', 'companies', 'objects'].includes(area)

  if (!local) return <div className="crm-workspace"><CrmEmpty title="Open People in the desktop workspace">Your contact database uses Worldview’s local server. Open the desktop app or local workspace to continue.</CrmEmpty></div>
  if (!fingerprint || restoredScope !== presentationScope) return <div className="crm-workspace">{status.error || !status.loading && status.data && !fingerprint ? <p className="crm-error" role="alert">{status.error || 'Reload Worldview to open People with a verified workspace identity.'}</p> : <Loading />}</div>
  const latestCapture = status.data?.lastBrowserSave
  const conflictingFields = (['domain', 'industry', 'location', 'description', 'tagline'] as const)
    .filter(field => new Set(mergeCompanies.map(company => company[field]?.trim()).filter(Boolean)).size > 1)
  const captureAction = <Button variant="primary" disabled={!writer} onClick={() => void captureProfile()}><Scan size={16} />Capture profile</Button>
  return <div className={`crm-workspace ${selected ? 'has-inspector' : ''} ${navOpen ? 'is-nav-open' : ''}`}>
    <a href="#crm-roster-content" className="knowledge-skip" onClick={event => { event.preventDefault(); mainScroll.current?.focus() }}>Skip to records</a>
    <aside className="crm-nav" aria-label="People navigation"><div className="crm-nav-heading"><Users size={19} weight="duotone" /><strong>People</strong><button className="crm-icon" aria-label="Close People navigation" onClick={() => setNavOpen(false)}><X size={17} /></button></div><nav>{([{ id: 'people', label: 'All people', icon: Users, count: status.data?.counts.people.active }, { id: 'companies', label: 'Companies', icon: Buildings, count: status.data?.counts.companies.active }, { id: 'tasks', label: 'Follow-ups', icon: CheckSquare, count: status.data?.dueTasks || undefined }, { id: 'calendar', label: 'Timeline', icon: CalendarBlank, count: undefined }, { id: 'suggestions', label: 'Suggestions', icon: Scan, count: undefined }, { id: 'review', label: 'Review', icon: FunnelSimple, count: (status.data?.pendingCandidates ?? 0) + (status.data?.pendingProposals ?? 0) || undefined }, { id: 'outreach', label: 'Outreach', icon: EnvelopeSimple, count: undefined }, { id: 'connections', label: 'Connections', icon: SlidersHorizontal, count: undefined }] as const).map(({ id, label, icon: Icon, count }) => <button key={id} onClick={() => navigate(id)} aria-current={area === id && !groupId ? 'page' : undefined}><Icon size={16} /><span>{label}</span>{count !== undefined && <small>{count.toLocaleString()}</small>}</button>)}</nav><div className="crm-group-heading"><span>Groups</span><button className="crm-icon" aria-label="Create group" disabled={!writer} onClick={() => setModal('group')}><Plus size={14} /></button></div><div className="crm-group-list">{metadata.groups.map((entry) => { let depth = 0, parent = entry.parentId; const seen = new Set([entry.id]); while (parent && !seen.has(parent) && depth < 4) { seen.add(parent); depth++; parent = metadata.groups.find((group) => group.id === parent)?.parentId ?? null } return <button key={entry.id} style={{ paddingLeft: 9 + depth * 12 }} aria-current={groupId === entry.id ? 'page' : undefined} onClick={() => navigate(entry.entityType === 'company' ? 'companies' : entry.entityType === 'object' ? 'objects' : 'people', entry.id)} title={entry.name}><GroupIdentity group={entry} size={22} /><span>{entry.name}</span><small>{groupCounts.get(entry.id) ?? 0}</small></button> })}</div><footer>{(nativeCapture || !writer) && <button type="button" title="Paste a public URL or review saved captures" onClick={() => collectProfile()}><FunnelSimple size={15} />Review captures</button>}<button onClick={() => setPhotoCheck(true)}><Camera size={15} />Photo check</button><button onClick={() => setModal('organize')} disabled={!writer}><GearSix size={15} />Manage groups & fields</button><button onClick={() => navigate('trash')} aria-current={area === 'trash' ? 'page' : undefined}><Trash size={15} />Trash</button><span><ShieldCheck size={13} />Cloud AI is off</span></footer></aside>
    <div id="crm-roster-content" tabIndex={-1} className="crm-main" ref={mainScroll} onKeyDown={dismissToolbarDisclosure} data-record-table={recordArea && layout === 'table' || undefined} data-group-density={group ? group.appearanceDensity ?? 'compact' : undefined} style={group && validGroupColor(group.color) ? { '--crm-accent': group.color } as CSSProperties : undefined}><button className="crm-mobile-nav crm-button" aria-expanded={navOpen} onClick={() => setNavOpen((old) => !old)}><List size={16} />People navigation</button>{!writer && <p className="crm-notice">This window is read only. Open the writing window to edit contacts.</p>}
      {(error || status.error) && <div className="crm-error" role="alert">{error || status.error}<button className="crm-icon" aria-label="Dismiss error" onClick={() => setError('')}><X size={14} /></button></div>}{notice && <p className="crm-notice" role="status">{notice}{mergeUndo && <button className="crm-link-button" disabled={!writer || !!busy} onClick={() => void action('undo-company-merge', async () => { await crmCommand({ operation: 'undo_merge', historyId: mergeUndo }); setMergeUndo(''); setNotice('Company merge undone.') })}>Undo merge</button>}</p>}
      {!recordArea && <div className="crm-section-capture">{captureAction}</div>}
      {recordArea && <>{group && layout !== 'network' && <GroupCover key={group.id} group={group} disabled={!writer || !!busy} onCustomize={() => setAppearanceOpen(true)} />}<header className="crm-people-heading"><div><h2 style={group ? { color: group.titleColor || undefined, fontFamily: group.titleFont === 'serif' ? 'Georgia, serif' : undefined } : undefined}>{layout === 'network' && group && <GroupIdentity group={group} size={28} />}{group?.name ?? (area === 'companies' ? 'Companies' : area === 'objects' ? 'Custom records' : area === 'trash' ? 'Trash' : rosterTitle || 'All people')}<small aria-label={pendingCount ? 'Loading record count' : undefined}>{pendingCount || page.error ? '…' : page.data.total.toLocaleString()}</small></h2>{group?.description && <p>{group.description}</p>}</div><div className="crm-heading-actions">{collection === 'people' && <a className="crm-button folio-shortcut" href="#/profiles?scope=contacts">Profiles</a>}{captureAction}{area !== 'trash' && <button className="crm-button" disabled={!writer || !!busy} onClick={() => setModal(collection === 'people' ? 'person' : collection === 'companies' ? 'company' : 'object')}><Plus size={16} />Add {entityType}</button>}<ActionMenu label="More roster actions" scope=".wv-action-trigger" items={[
        ...(area === 'companies' ? [{ label: 'Fill company details', disabled: !writer || !!busy, run: () => setCompanyPopulationOpen(true) }] : []),
        ...(collection === 'people' && area !== 'trash' ? [{ label: 'Fill profiles', disabled: !writer || !!busy, run: () => setPopulationOpen(true) }] : []),
        ...(group ? [{ label: 'Customize group', disabled: !writer || !!busy, run: () => setAppearanceOpen(true) }] : []),
        ...(latestCapture && !group && area !== 'trash' ? [{
          label: `Last browser save · ${latestCapture.name}`,
          run: () => { location.hash = '#/people?' + (latestCapture.kind === 'company' ? 'tab=companies&company=' : 'person=') + encodeURIComponent(latestCapture.id) },
        }] : []),
        { label: 'Export CRM', run: () => setExportOpen(true) },
      ]} /></div></header>
      {groupTypes.length > 1 && <div className="crm-entity-tabs" aria-label="Group record types">{groupTypes.map((type) => <button key={type} aria-pressed={entityType === type} onClick={() => { setColumns(defaultColumns(type)); setFilter(null); setFilterOpen(false); setColumnsOpen(false); setArea(type === 'company' ? 'companies' : type === 'object' ? 'objects' : 'people'); setOffset(0); setSelected(null); setSelectedIds(new Set()); setView(''); setSort([{field:type === 'person' ? 'fullName' : 'name',direction:'asc'}]); if(type !== 'person') setLayout('table') }}>{type === 'person' ? 'People' : type === 'company' ? 'Companies' : 'Custom records'}<span>{metadata.memberships.filter((member) => member.groupId === groupId && member.entityType === type).length}</span></button>)}</div>}<div className="crm-view-row"><select className="crm-layout-select" aria-label="Roster layout" value={layout} onChange={event => {
        setLayout(event.target.value as typeof layout)
        setMapCity('')
        setOffset(0)
      }}>
        <option value="table">Table</option>
        {collection === 'people' && <option value="gallery">Gallery</option>}
        <option value="board">Pipeline</option>
        {collection === 'people' && <option value="network">Network</option>}
        {(area === 'people' || area === 'companies') && <option value="places">Places</option>}
      </select><select className="crm-view-select" aria-label="Saved view" value={viewId} onChange={(event) => { if (event.target.selectedOptions[0]?.hasAttribute('data-save-view')) {
        setViewName(views.find(view => view.id === viewId)?.name ?? '')
        setSaveView(true)
        return
      }
      const view = views.find(view => view.id === event.target.value)
      if (view) applyView(view)
      else {
        setView('')
        setLayout('table')
        setFilter(null)
        setFilterDraft(initialFilter)
        setColumns(defaultColumns(entityType))
        setSort([{ field: collection === 'people' ? 'fullName' : 'name', direction: 'asc' }])
        setOffset(0)
      }
      }}><option value="">Default view</option>{views.map((view) => <option value={view.id} key={view.id}>{view.name}</option>)}<option data-save-view disabled={!writer} value="__save_current_view">Save view…</option></select></div>
      {layout !== 'network' && layout !== 'places' && <><div className="crm-toolbar"><label className="crm-search"><MagnifyingGlass size={16} /><input aria-label="Search contacts" placeholder={`Search ${collection}…`} value={query} onChange={(event) => setQuery(event.target.value)} /><kbd>/</kbd></label><button className={`crm-button ${filter ? 'is-active' : ''}`} aria-controls="crm-filter-panel" onClick={() => { setFilterDraft(filter ?? initialFilter); setFilterOpen((old) => !old); setColumnsOpen(false) }} aria-expanded={filterOpen}><FunnelSimple size={15} />Filter{filterCount > 0 && <span className="crm-filter-count" aria-label={`${filterCount} active ${filterCount === 1 ? 'condition' : 'conditions'}`}>{filterCount}</span>}</button><label className="crm-sort"><span className="knowledge-sr-only">Sort contacts</span><select aria-label="Sort contacts" aria-describedby="crm-sort-direction" value={sort[0]?.field ?? ''} onChange={(event) => { setSort(event.target.value ? [{ field: event.target.value, direction: sort[0]?.direction ?? 'asc' }] : []); setOffset(0) }}><option value="">Original order</option><option value={collection === 'people' ? 'fullName' : 'name'}>Name</option>{collection === 'people' && <option value="companyNames">Company</option>}
        {collection !== 'objects' && <option value="lastInteractionAt">Last logged interaction</option>}
        {sort[0]?.field && !['fullName', 'name', 'companyNames', 'lastInteractionAt', 'updatedAt', 'createdAt'].includes(sort[0].field) && !headers.has(sort[0].field) && <option value={sort[0].field}>{columnLabels[sort[0].field] ?? sort[0].field}</option>}
        <option value="updatedAt">Last edited</option><option value="createdAt">Date added</option>{fields.map((field) => <option key={field.id} value={`field:${field.id}`}>{field.name}</option>)}</select><button className="crm-icon" title={sortDirection ? `${sortDirection} · Reverse sort` : 'Choose a sort field'} aria-label="Reverse sort direction" aria-describedby="crm-sort-direction" disabled={!sort.length} onClick={() => setSort((old) => old.map((value) => ({ ...value, direction: value.direction === 'asc' ? 'desc' : 'asc' })))}>{sort[0]?.direction === 'desc' ? <ArrowDown size={14} /> : <ArrowUp size={14} />}</button><span id="crm-sort-direction" className="knowledge-sr-only">{sortDirection}</span></label><button className="crm-button" aria-controls="crm-columns-panel" onClick={() => { setColumnsOpen((old) => !old); setFilterOpen(false) }} aria-expanded={columnsOpen}><Columns size={15} /><span>Columns</span></button></div>
      {filterOpen && <div id="crm-filter-panel" className="crm-filter-panel" role="group" aria-label="Filter conditions"><CrmFilters value={filterDraft} fields={fields} onChange={setFilterDraft} /><footer><button className="crm-link-button" onClick={() => { setFilter(null); setFilterDraft(initialFilter); setOffset(0); setFilterOpen(false) }}>Clear filters</button><button className="crm-button is-primary" onClick={() => { setFilter(countConditions(filterDraft) ? filterDraft : null); setOffset(0); setFilterOpen(false) }}>Apply filters</button></footer></div>}
      {columnsOpen && <div id="crm-columns-panel" className="crm-columns-panel" role="group" aria-label="Table columns"><div className="crm-column-order"><span>Column order</span>{columns.map((column, index) => <div key={column}><small>{headers.get(column) ?? columnLabels[column] ?? column}</small><button className="crm-icon" aria-label={`Move ${column} column left`} disabled={!index} onClick={() => setColumns((old) => {const next = [...old];[next[index - 1],next[index]]=[next[index],next[index - 1]];return next})}><CaretLeft size={12}/></button><button className="crm-icon" aria-label={`Move ${column} column right`} disabled={index === columns.length - 1} onClick={() => setColumns((old) => {const next = [...old];[next[index],next[index + 1]]=[next[index + 1],next[index]];return next})}><CaretRight size={12}/></button></div>)}</div>{[...availableColumns.map(key => [key, columnLabels[key]]), ...fields.map(field => [`field:${field.id}`, field.name])].map(([key, label]) => <label key={key}><input type="checkbox" checked={columns.includes(key)} disabled={key === 'name'} onChange={(event) => setColumns((old) => event.target.checked ? [...old, key] : old.filter((column) => column !== key))} />{label}</label>)}<button type="button" className="crm-link-button" onClick={() => setColumns(defaultColumns(entityType))}>Reset columns</button>{groupId && <><button className="crm-link-button" disabled={!writer} onClick={() => setModal('field')}><Plus size={14} />Add custom field</button><button className="crm-link-button" disabled={!writer} onClick={() => setFieldManager(true)}><GearSix size={14}/>Manage fields & stages</button></>}</div>}
      {page.error && <p className="crm-error" role="alert">{page.error} <button type="button" className="crm-link-button" onClick={page.refresh}>Retry</button></p>}<span className="knowledge-sr-only" role="status">{searchPending ? (rows.length ? 'Updating records…' : 'Loading records…') : ''}</span>
      {layout === 'board' ? pipelineField ? <div className="crm-board">{pipelineStages.map((option) => { const cards = board.get(option.id) ?? []; return <section key={option.id} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (option.original) return; const row = rows.find((row) => row.id === event.dataTransfer.getData('text/worldview-contact')); if (row) void action(row.id, () => move(row, option.id)) }}><header><span className="crm-dot" /><h3>{option.label}</h3><small>{cards.length}</small></header>{cards.map((row) => <article key={row.id} draggable={writer && !busy} onDragStart={(event) => event.dataTransfer.setData('text/worldview-contact', row.id)}><button className="crm-person-cell" onClick={() => setSelected(row)}>{collection === 'companies' ? <OrganizationMark allowRemote={false} company={row as CrmCompany} name={entityName(row)} /> : <CrmAvatar name={entityName(row)} assetId={collection === 'people' ? (row as CrmPerson).avatarAssetId : null} />}<strong>{entityName(row)}</strong></button><p>{String(row.jobTitle || row.description || '')}</p><select aria-label={`Move ${entityName(row)} to stage`} disabled={!writer || !!busy} value={option.id} onChange={(event) => void action(row.id, () => move(row, event.target.value))}><option value="">Unassigned</option>{option.original && <option value="__original__" disabled>Original value retained</option>}{pipelineField.options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></article>)}</section> })}</div> : <CrmEmpty title="Give this group a pipeline">Add a single-select custom field with your own stages to use a board.<br /><button className="crm-button" disabled={!groupId || !writer} onClick={() => setModal('field')}><Plus size={14} />Add pipeline field</button>{!groupId && ' Choose a group first.'}</CrmEmpty> : layout === 'gallery' && collection === 'people' ? <CrmContactGallery people={rows as CrmPerson[]} companies={metadata.companies} groups={metadata.groups} memberships={metadata.memberships} selectedIds={selectedIds} onSelect={openPerson} onToggle={id => setSelectedIds(old => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next })} /> : <div className="crm-table-scroll" ref={scroll} role="region" tabIndex={0} aria-label={`Scroll ${collection} table`}>
        <table className="crm-table" style={{ minWidth: tableWidth }} aria-label={`${group?.name ?? collection} records`} aria-busy={searchPending} aria-rowcount={pendingCount ? -1 : page.data.total + 1}>
          <thead>{table.getHeaderGroups().map(headerGroup => <tr key={headerGroup.id} style={{ display: 'grid', gridTemplateColumns: widths }}>
            {headerGroup.headers.map((header, index) => {
              const key = header.column.id, field = sortField(key)
              const sortable = !['select', 'groups'].includes(key)
              const direction = sort[0]?.field === field ? sort[0]?.direction : undefined
              return <th key={header.id} scope="col" data-pin={pins(key, index)} aria-sort={direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : undefined}>
                {key === 'select' ? <RosterCheckbox label={`Select all ${collection === 'people' ? 'contacts' : collection === 'companies' ? 'companies' : 'records'} ${continuous ? 'in this view' : 'on this page'}`}
                  disabled={searchPending || !rows.length} checked={checkedRows > 0 && checkedRows === rows.length} mixed={checkedRows > 0 && checkedRows < rows.length}
                  onToggle={check => setSelectedIds(check ? new Set(rows.map(row => row.id)) : new Set())} /> : sortable ? <button type="button" className="crm-column-sort" title={headers.get(key) ?? columnLabels[key]} onClick={() => changeSort(field)}>
                  <span><table.FlexRender header={header} /></span>
                  {direction === 'asc' ? <ArrowUp size={12} aria-hidden="true" /> : direction === 'desc' ? <ArrowDown size={12} aria-hidden="true" /> : null}
                </button> : <table.FlexRender header={header} />}
              </th>
            })}
          </tr>)}</thead>
          <tbody inert={resultsFromEarlierQuery || undefined} style={{ height: pendingCount ? rowHeight * 4 : virtual.getTotalSize(), position: 'relative', display: 'block' }}>
            {pendingCount && [0, 1, 2, 3].map(index => <tr key={index} aria-hidden="true" className="crm-placeholder-row" style={{ height: rowHeight }}>
              <td colSpan={tableColumns.length}><span /><span /><span /></td>
            </tr>)}
            {virtual.getVirtualItems().map(item => {
              const row = table.getRowModel().rows[item.index]
              return <tr key={row.id} ref={virtual.measureElement} data-index={item.index} data-entity-id={row.original.id} aria-rowindex={(continuous ? 0 : offset) + item.index + 2} data-open={selected?.id === row.original.id || undefined} data-selected={selectedIds.has(row.original.id)}
                data-even={item.index % 2 === 1 || undefined}
                style={{ position: 'absolute', top: 0, transform: `translateY(${item.start - tableMargin}px)`, display: 'grid', gridTemplateColumns: widths, minHeight: rowHeight, width: '100%' }}>
                {row.getAllCells().map((cell, index) => <td key={cell.id} data-pin={pins(cell.column.id, index)}>{cell.column.id === 'select' ? <RosterCheckbox label={`Select ${entityName(row.original)}`}
                  disabled={searchPending} checked={selectedIds.has(row.original.id)} onToggle={check => setSelectedIds(old => {
                    const next = new Set(old)
                    if (check) next.add(row.original.id)
                    else next.delete(row.original.id)
                    return next
                  })} /> : cell.column.id === 'name' || cell.column.id === 'fullName'
                    ? <RosterNameCell record={row.original} collection={collection} portraitSize={portraitSize} disabled={!writer || !!busy} onOpen={setSelected} />
                    : <table.FlexRender cell={cell} />}</td>)}
              </tr>
            })}
          </tbody>
        </table>
        {!rows.length && !searchPending && !page.error && <CrmEmpty title={query || filter ? (query ? `No records match “${query}”` : 'No records match this view') : area === 'trash' ? 'Nothing in Trash' : collection === 'companies' ? 'No companies yet' : 'A place for your people'}>{query || filter ? <button type="button" className="crm-link-button" onClick={() => { setQuery(''); setFilter(null); setFilterDraft(initialFilter); setOffset(0) }}>Clear {query && filter ? 'search and filters' : query ? 'search' : 'filters'}</button> : collection === 'companies' ? 'Add a company or connect a source to begin.' : 'Add someone or connect a source to begin.'}</CrmEmpty>}
      </div>}

      <footer className="crm-pagination"><span>{searchPending && rows.length ? 'Updating records…' : page.error ? 'Count unavailable' : pendingCount ? 'Loading records…' : continuous ? `${page.data.total.toLocaleString()} ${collection === 'people' ? 'people' : collection === 'companies' ? 'companies' : 'records'}` : page.data.total ? `${offset + 1}–${offset + rows.length} of ${page.data.total.toLocaleString()}` : '0 records'}{layout === 'board' ? ' · current page' : ''}</span>{layout === 'table' && <CrmTableZoom />}{!continuous && <><button className="crm-icon" disabled={!offset || page.loading} aria-label="Previous contact page" onClick={() => setOffset((old) => Math.max(0, old - pageSize))}><CaretLeft size={17} /></button><button className="crm-icon" disabled={page.data.nextOffset === null || page.loading} aria-label="Next contact page" onClick={() => setOffset(page.data.nextOffset!)}><CaretRight size={17} /></button></>}<span className="crm-save-state"><ShieldCheck size={12} />Saved on your Mac</span></footer>
      {selectedIds.size > 0 && !searchPending && !page.error && <div className="crm-bulk-bar" role="group" aria-label="Selected records" ref={bulkBar}><strong>{selectedIds.size} selected</strong>{collection === 'companies' && area !== 'trash' && <button className="crm-button" disabled={selectedIds.size < 2 || selectedIds.size > 101 || !writer || !!busy} onClick={() => { const companies = rows.filter(row => selectedIds.has(row.id)) as CrmCompany[]; setMergeReview('initial'); setMergeCompanies(companies); setMergeSurvivor(companies[0]?.id ?? ''); setError('') }}>Merge companies</button>}<select aria-label="Group for selected contacts" value={bulkGroup} onChange={(event) => setBulkGroup(event.target.value)}><option value="">Add to group…</option>{metadata.groups.filter((group) => group.entityType === entityType || Array.isArray(group.entityTypes) && group.entityTypes.includes(entityType) || metadata.memberships.some((member)=>member.groupId===group.id&&member.entityType===entityType)).map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select><button className="crm-button" disabled={!bulkGroup || !!busy || !writer} onClick={() => void action('bulk-group', async () => { for (const id of selectedIds) await crmCommand({ operation: 'membership', groupId: bulkGroup, entity: { type: entityType, id } }); setNotice('Selected contacts added to group.'); setSelectedIds(new Set()) })}>Add</button><button className="crm-button" onClick={() => downloadCrm('Selected-contacts.json', rows.filter((row) => selectedIds.has(row.id)))}>Export selection</button><button className="crm-button" disabled={!writer || !!busy} aria-label={area === 'trash' ? 'Restore selected records' : 'Delete selected records'} onClick={() => selectedIds.size > 10 ? setConfirmArchive(true) : void action('archive', bulkArchive)}><Trash size={17} />{area === 'trash' ? 'Restore' : 'Delete'}</button><button className="crm-icon" aria-label="Clear selection" onClick={() => setSelectedIds(new Set())}><X size={15} /></button></div>}</>}
      {layout === 'places' && collection !== 'objects' && <Suspense fallback={<Loading />}><PeoplePlaces initialCity={mapCity} groupId={groupId} filter={filter} search={debouncedQuery} revision={status.data?.revision} collection={collection} onSelect={setSelected} /></Suspense>}{layout === 'network' && collection === 'people' && <Suspense fallback={<Loading />}><PeopleNetwork key={hash} initialQuery={new URLSearchParams(hash.split('?')[1]).get('network') ?? ''} groupId={groupId || undefined} onSelectPerson={openPerson} /></Suspense>}</>}
      {area === 'suggestions' && <MergeSuggestions writer={writer} reviewCompanies={companies => { setMergeReview('initial'); setMergeCompanies(companies); setMergeSurvivor(companies[0].id) }} />}{area === 'trash' && <CrmTrash />}{area === 'tasks' && <TaskWorkspace onSelectPerson={openPerson} />}{area === 'calendar' && <InteractionWorkspace onSelectPerson={openPerson} />}
      {area === 'review' && <Suspense fallback={<Loading />}><CrmReview onSelectPerson={openPerson} onOpenCapture={id => { setCaptureId(id); setCaptureOpen(true) }} /></Suspense>}{area === 'outreach' && <Suspense fallback={<Loading />}><CrmOutreach disabled={!writer} /></Suspense>}{area === 'connections' && <CrmConnections writer={writer} local={local} onChanged={status.refresh} />}
    </div>
    {selectedPerson && <Suspense fallback={<Loading />}><PersonInspector key={selectedPerson.id} person={selectedPerson} onBrowseAffiliation={browseAffiliation} onNearby={city => { navigate('people'); setQuery(''); setDebouncedQuery(''); setMapCity(city); setLayout('places') }} onOpenCompany={company => { navigate('companies'); setSelected(company) }} onCollectProfile={() => collectProfile(selectedPerson.urls.find(url => /linkedin\.com\/in\//i.test(url)) ?? selectedPerson.urls[0] ?? '')} onClose={closePerson} onChanged={status.refresh} onSelectPerson={(id) => void crmGet<CrmDetail>(`people/${encodeURIComponent(id)}`).then((detail) => setSelected(detail.record)).catch((cause) => setError(crmMessage(cause)))} /></Suspense>}
    {selected && !selectedPerson && <EntityInspector key={selected.id} entity={selected} collection={inspectorCollection} onSelectPerson={openPerson} onCollectProfile={() => collectProfile(Array.isArray(selected.urls) ? String(selected.urls[0] ?? '') : '')} onClose={() => { setSelected(null); if (new URLSearchParams(location.hash.split('?')[1]).has('company')) location.hash = '#/people?tab=companies' }} onChanged={() => { if (inspectorCollection !== 'companies') setSelected(null); status.refresh() }} />}
    {captureOpen && <ProfileCapturePanel key={captureId || 'inbox'} draftId={captureId || undefined} initialUrl={captureUrl} disabled={!writer} onClose={closeCapture} onApplied={() => status.refresh()} />}
    {photoCheck && <PhotoCoveragePanel onClose={() => setPhotoCheck(false)} onSelect={id => { setPhotoCheck(false); void crmGet<CrmDetail>(`people/${encodeURIComponent(id)}`).then(detail => setSelected(detail.record)).catch(cause => setError(crmMessage(cause))) }} onShowMissing={() => { setPhotoCheck(false); navigate('people'); setLayout('gallery'); const missingFilter: CrmFilter = { op: 'and', rules: [{ field: 'avatarAssetId', operator: 'empty' }] }; setFilter(missingFilter); setFilterDraft(missingFilter) }} />}
    {companyPopulationOpen && <CompanyPopulation disabled={!writer} onClose={() => setCompanyPopulationOpen(false)} onShowMissing={() => {
      setCompanyPopulationOpen(false); navigate('companies'); setQuery(''); setDebouncedQuery('')
      const missing: CrmFilter = { op: 'or', rules: ['domain', 'description', 'logoAssetId'].map(field => ({ field, operator: 'empty' })) }
      setFilter(missing); setFilterDraft(missing)
    }} />}
    {populationOpen && <CrmProfilePopulation key={groupId || 'all'} groupId={groupId || undefined} groupName={group?.name} disabled={!writer} onClose={() => setPopulationOpen(false)} onChanged={status.refresh} />}
    {appearanceOpen && group && <GroupAppearanceDialog key={group.id} group={group} disabled={!writer} onClose={() => setAppearanceOpen(false)} onSaved={() => { status.refresh(); setNotice('Group appearance saved.') }} />}
    {fieldManager && group && <CrmFieldManager group={group} entityType={entityType} onClose={() => setFieldManager(false)} onChanged={status.refresh} disabled={!writer} />}
    {modal && <CreateRecordDialog kind={modal} group={modal === 'field' && group ? { ...group, entityType } : group} groups={metadata.groups} writer={writer} onClose={() => setModal(null)} onCreated={(record) => { setModal(null); if (record && (modal === 'person' || modal === 'company')) setSelected(record as Entity); status.refresh() }} />}
    {exportOpen && <CrmDialog title="Export your people" onClose={() => setExportOpen(false)}><p className="crm-muted">Keep a portable archive, or export the records in your current view as a spreadsheet.</p><div className="crm-export-options"><button className="crm-button" disabled={!!busy} onClick={() => void action('export-csv', exportCsv)}><DownloadSimple size={16}/>Current view as CSV</button><button className="crm-button" disabled={!!busy} onClick={() => void action('export', async()=>{await exportData();setExportOpen(false)})}><DownloadSimple size={16}/>Complete CRM archive as JSON</button><a className="crm-link-button" href="#/sources?connection=export" onClick={()=>setExportOpen(false)}>Back up the workspace with original files<ArrowUpRight size={13}/></a></div>{error&&<p className="crm-error" role="alert">{error}</p>}</CrmDialog>}
    {saveView && <CrmDialog title="Save this view" onClose={() => setSaveView(false)}><form className="crm-form" onSubmit={(event) => { event.preventDefault(); void action('save-view', async () => { const existing = metadata.views.find((view) => view.id === viewId), record = { name: viewName.trim(), groupId: groupId || null, collection, layout, filter, columns, sort, groupBy: pipelineField?.id ?? null }; const result = await crmCommand(existing ? { operation: 'update', collection: 'views', id: existing.id, expectedRecordRevision: existing.revision, patch: record } : { operation: 'create', collection: 'views', record }); setView(result.record?.id ?? ''); setSaveView(false); setNotice('View saved.') }) }}><label>View name<input autoFocus required value={viewName} onChange={(event) => setViewName(event.target.value)} /></label><p>Stores this group, layout, filters, columns and sort order.</p>{error && <p className="crm-error" role="alert">{error}</p>}<button className="crm-button is-primary" disabled={!viewName.trim() || !!busy}>Save view</button>{viewId && <button type="button" className="crm-link-button" onClick={() => { setView(''); setViewName('') }}>Save as a new view instead</button>}</form></CrmDialog>}
    {mergeCompanies.length > 1 && <CrmDialog title="Merge selected companies" onClose={() => { if (!busy) setMergeCompanies([]) }}><div className="crm-form"><p>Keep one company and combine {mergeCompanies.length} records. Linked people, roles, groups, notes, tasks and activity will move to it. Empty details are filled from the other companies; conflicting details remain in retained history. You can undo the merge until a merged record is edited.</p>{mergeReview !== 'initial' && <p ref={mergeReviewMessage} tabIndex={-1} className="crm-notice">{mergeReview === 'updated'
      ? 'Company details changed. Review the updated comparison and confirm the merge again.'
      : 'A selected company is no longer available. Cancel and choose the active companies to merge.'}</p>}<label>Company to keep<select value={mergeSurvivor} disabled={!!busy || mergeReview === 'unavailable'} onChange={event => setMergeSurvivor(event.target.value)}>{mergeCompanies.map(company => <option key={company.id} value={company.id}>{company.name} — {company.domain || 'No domain'}</option>)}</select></label>{conflictingFields.length > 0 ? <div className="crm-merge-comparison" tabIndex={0} role="region" aria-label="Compare conflicting company details">
      <table><caption>Conflicting details</caption><thead><tr><th scope="col">Field</th>{mergeCompanies.map(company => <th key={company.id} scope="col">{company.name}{company.id === mergeSurvivor && <small>Company to keep</small>}</th>)}</tr></thead>
      <tbody>{conflictingFields.map(field => <tr key={field}><th scope="row">{field}</th>{mergeCompanies.map(company => <td key={company.id}>{company[field]?.trim() || '—'}</td>)}</tr>)}</tbody></table>
    </div> : <ul aria-label="Companies in this merge">{mergeCompanies.map(company => <li key={company.id}>{company.name}{company.domain && ` · ${company.domain}`}</li>)}</ul>}
      {impact.loading ? <p role="status">Checking linked records…</p> : impact.error ? <p role="alert">{impact.error} <button type="button" className="crm-link-button" onClick={impact.refresh}>Retry</button></p> : impact.data && <section aria-label="Links affected">
        <strong>Links affected</strong>
        {Object.keys(impact.data.counts).length ? <dl className="crm-merge-counts">{Object.entries(impact.data.counts).map(([kind, count]) => <div key={kind}><dt>{mergeLinkLabels[kind] ?? kind}</dt><dd>{count}</dd></div>)}</dl> : <p>No linked records to move.</p>}
      </section>}
      {error && <p className="crm-error" role="alert">{error}</p>}<div className="crm-dialog-actions"><button className="crm-button" disabled={!!busy} onClick={() => setMergeCompanies([])}>Cancel</button><button className="crm-button is-primary" disabled={!writer || !!busy || !mergeSurvivor || mergeReview === 'unavailable' || impact.loading || !!impact.error || !impact.data} onClick={() => void action('merge-companies', confirmCompanyMerge)}>{busy === 'merge-companies' ? 'Merging…' : `Merge ${mergeCompanies.length} companies`}</button></div></div></CrmDialog>}
    {confirmArchive && <CrmDialog title={area === 'trash' ? 'Restore these records?' : 'Move these records to Trash?'} onClose={() => setConfirmArchive(false)}><p>{selectedIds.size} selected records. Their comments, source records and history remain saved.</p>{error && <p className="crm-error" role="alert">{error}</p>}<div className="crm-dialog-actions"><button className="crm-button" onClick={() => setConfirmArchive(false)}>Cancel</button><button className="crm-button is-primary" disabled={!!busy} onClick={() => void action('archive', bulkArchive)}>{area === 'trash' ? 'Restore' : 'Move to Trash'}</button></div></CrmDialog>}
  </div>
}

export function CreateRecordDialog({ kind, group, groups, writer, onClose, onCreated }: { kind: 'person' | 'company' | 'object' | 'group' | 'field' | 'organize'; group?: CrmGroup; groups: CrmGroup[]; writer: boolean; onClose: () => void; onCreated: (record?: CrmBase) => void }) {
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [description, setDescription] = useState(''), [parent, setParent] = useState(group?.id ?? ''), [type, setType] = useState(kind === 'group' ? 'person' : 'text'), [options, setOptions] = useState('To contact, In conversation, Connected'), [error, setError] = useState(''), [busy, setBusy] = useState(false), [editId, setEditId] = useState('')
  const [captureInstead, setCaptureInstead] = useState(false)
  const [personalWebsite, setPersonalWebsite] = useState(''), [enrichmentPending, setEnrichmentPending] = useState(false)
  const enrichmentRequest = useRef(crypto.randomUUID())
  const created = useRef<CrmBase | null>(null), [createdRecord, setCreatedRecord] = useState<CrmBase | null>(null)
  const fieldOptions = useMemo(() => options.split(',').map((label, order) => ({ id: crypto.randomUUID(), label: label.trim(), order })).filter(option => option.label), [options])
  async function save(event: FormEvent) { const enrich = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('data-enrich') === 'true'; event.preventDefault(); if (!writer || busy) return; setBusy(true); setError(''); try {
    let record: Record<string, unknown> = { name: name.trim(), description }; const collection: 'people' | 'companies' | 'objects' | 'groups' | 'fields' = kind === 'company' ? 'companies' : kind === 'object' ? 'objects' : kind === 'group' || kind === 'organize' ? 'groups' : kind === 'field' ? 'fields' : 'people'
    if (kind === 'person') { const parts = name.trim().split(/\s+/); record = { fullName: name.trim(), firstName: parts[0] ?? '', lastName: parts.slice(1).join(' '), emails: email.trim() ? [email.trim()] : [], urls: personalWebsite.trim() ? [/^https?:\/\//i.test(personalWebsite.trim()) ? personalWebsite.trim() : 'https://' + personalWebsite.trim()] : [], description } }
    if (kind === 'company') record.domain = email.trim()
    if (kind === 'object') record.objectType = email.trim() || group?.objectType || 'record'
    if (kind === 'group' || kind === 'organize') record = { ...record, parentId: parent || null, entityType: type, visibility: 'private' }
    if (kind === 'field') { if (!group) throw new Error('Select a group for this field.'); record = { name: name.trim(), type, groupId: group.id, entityType: group.entityType, options: type === 'singleSelect' || type === 'multiSelect' ? fieldOptions : [] } }
    const original = groups.find((entry) => entry.id === editId), result = created.current ? { record: created.current } : await crmCommand(original && kind === 'organize' ? { operation: 'update', collection, id: original.id, expectedRecordRevision: original.revision, patch: record } : { operation: 'create', collection, record })
    if (group && result.record && ['people', 'companies', 'objects'].includes(collection)) { created.current = result.record; setCreatedRecord(result.record); await crmCommand({ operation: 'membership', groupId: group.id, entity: { type: typeFor(collection as Collection), id: result.record.id } }) }
    const site = kind === 'person' ? personalWebsite.trim() : kind === 'company' ? email.trim() : ''
    if (enrich && site && result.record) {
      created.current = result.record; setCreatedRecord(result.record); setEnrichmentPending(true)
      const url = /^https?:\/\//i.test(site) ? site : 'https://' + site
      const receipt = await profileCapturePost<{ status: string; message?: string; record?: CrmBase }>('enrich-url', {
        type: kind, targetId: result.record.id, url, requestId: enrichmentRequest.current
      })
      if (receipt.status !== 'saved' || !receipt.record) throw new Error(receipt.message || 'The website needs review in Collect profile.')
      onCreated(receipt.record); return
    }
    onCreated(result.record)
  } catch (cause) { setError(crmMessage(cause)) } finally { setBusy(false) } }
  return <CrmDialog title={kind === 'organize' ? 'Organize your groups' : kind === 'field' ? 'Add custom field' : `Add ${kind}`} onClose={onClose}>{(kind === 'person' || kind === 'company') && !createdRecord && <button type="button" className="crm-link-button" disabled={busy} onClick={() => setCaptureInstead(value => !value)}>{captureInstead ? 'Enter details manually' : 'Add from a website'}</button>}{captureInstead && (kind === 'person' || kind === 'company') ? <div className="crm-form"><label>Name for website lookup<input value={name} onChange={e => setName(e.target.value)} /></label><WebsiteEnrichment name={name} type={kind} disabled={!writer} groupId={group?.id} onSaved={onCreated} /></div> : <form className="crm-form" onSubmit={(event) => void save(event)}><fieldset disabled={!!createdRecord || busy}>{kind === 'organize' && <label>Group<select value={editId} onChange={(event) => { const entry = groups.find((group) => group.id === event.target.value); setEditId(entry?.id ?? ''); setName(entry?.name ?? ''); setDescription(entry?.description ?? ''); setParent(entry?.parentId ?? ''); setType(entry?.entityType ?? 'person') }}><option value="">Create a new group</option>{groups.map((group) => <option value={group.id} key={group.id}>{group.name}</option>)}</select></label>}<label>{kind === 'person' ? 'Full name' : 'Name'}<input autoFocus value={name} required onChange={(event) => setName(event.target.value)} placeholder={kind === 'field' ? 'Status, priority, where we met…' : undefined} /></label>{['person', 'company', 'object'].includes(kind) && <label>{kind === 'person' ? 'Email' : kind === 'company' ? 'Website domain' : 'Record type'}<input type={kind === 'person' ? 'email' : 'text'} value={email} onChange={(event) => setEmail(event.target.value)} /></label>}{kind === 'person' && <label>Website (optional)<input value={personalWebsite} onChange={e => setPersonalWebsite(e.target.value)} placeholder="Optional profile URL" /></label>}{(kind === 'person' || kind === 'company') && <ExistingRecordSuggestions kind={kind} name={name} email={email} disabled={busy || !writer} onChoose={row => {
    if (!group) { onCreated(row); return }
    setBusy(true); setError('')
    void crmCommand({ operation: 'membership', groupId: group.id, entity: { type: kind, id: row.id } }).then(() => onCreated(row)).catch(cause => setError(crmMessage(cause))).finally(() => setBusy(false))
  }} />}{['group', 'organize', 'field'].includes(kind) && <label>{kind === 'field' ? 'Field type' : 'Contains'}<select value={type} onChange={(event) => setType(event.target.value)}>{(kind === 'field' ? [['text', 'Text'], ['singleSelect', 'Single select / pipeline'], ['multiSelect', 'Multiple select'], ['number', 'Number'], ['date', 'Date'], ['checkbox', 'Checkbox'], ['person', 'Contact reference'], ['url', 'URL']] : [['person', 'People'], ['company', 'Companies'], ['object', 'Custom records']]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}{['group', 'organize'].includes(kind) && <label>Parent folder<select value={parent} onChange={(event) => setParent(event.target.value)}><option value="">Top level</option>{groups.filter((group) => group.id !== editId).map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>}{kind === 'field' && ['singleSelect', 'multiSelect'].includes(type) && <label>Options, separated by commas<textarea value={options} onChange={(event) => setOptions(event.target.value)} /></label>}{kind !== 'field' && <label>Notes<textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="A little context…" /></label>}</fieldset>{createdRecord && <p role="status">{enrichmentPending ? 'Saved. You can open this record and add details yourself, or retry enrichment.' : 'The record is saved. Retry to finish adding it to this group.'}</p>}{error && <p className={enrichmentPending ? 'crm-muted' : 'crm-error'} role={enrichmentPending ? 'status' : 'alert'}>{enrichmentPending ? 'Enrichment is unavailable. Your entered details are saved.' : error}</p>}
      {!createdRecord && (kind === 'person' || kind === 'company') && <p className="crm-muted">Add the details you know. A website can help find more information when you choose enrichment.</p>}
      <footer className="crm-dialog-actions">
        <button type="button" className="crm-button" disabled={busy} onClick={onClose}>{createdRecord ? 'Close' : 'Cancel'}</button>
        {createdRecord && enrichmentPending ? <button type="button" className="crm-button is-primary" disabled={busy} onClick={() => onCreated(createdRecord)}>Open saved {kind}</button> : <button type="submit" className="crm-button is-primary" disabled={!writer || busy || !name.trim()}>{busy ? 'Saving…' : createdRecord ? 'Finish adding to group' : editId ? 'Save changes' : kind === 'person' || kind === 'company' ? 'Create ' + kind : 'Create'}</button>}
        {(kind === 'person' || kind === 'company') && (kind === 'person' ? personalWebsite.trim() : email.trim()) && (!createdRecord || enrichmentPending) && <button type="submit" data-enrich="true" className="crm-button" disabled={!writer || busy || !name.trim()}>{busy && enrichmentPending ? 'Enriching…' : enrichmentPending ? 'Retry enrichment' : 'Save & enrich'}</button>}
      </footer></form>}</CrmDialog>
}

function EntityInspector({ entity, collection, onClose, onChanged, onCollectProfile, onSelectPerson }: { onSelectPerson: (person: CrmPerson) => void; entity: Entity; collection: Collection; onClose: () => void; onChanged: () => void; onCollectProfile?: () => void }) {
  const detail = useCrmQuery<CrmDetail<Entity> | null>(`${collection}/${encodeURIComponent(entity.id)}`, null), [name, setName] = useState(entityName(entity)), [description, setDescription] = useState(String(entity.description ?? '')), [note, setNote] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), writer = useRepoStatus((state) => state.writer)
  const [companyPane, setCompanyPane] = useState(new URLSearchParams(location.hash.split('?')[1]).get('pane')==='mentions'?'Mentions':'Details')
  const [reviewedEntity, setReviewedEntity] = useState(entity)
  const company = collection === 'companies', stale = !!detail.data && detail.data.record.revision !== reviewedEntity.revision
  async function save(comment = false) {
    if (!detail.data || busy || !writer) return
    if (!comment && stale) { setError('This record changed. Review the latest details before saving.'); return }
    setBusy(true); setError('')
    try {
      await crmCommand(comment ? { operation: 'comment', record: { body: note, bodyFormat: 'markdown', entityRefs: [{ type: typeFor(collection), id: entity.id }] } } : { operation: 'update', collection, id: entity.id, expectedRecordRevision: reviewedEntity.revision, patch: { name, description } })
      if (comment) { setNote(''); detail.refresh() } else onChanged()
    } catch (cause) { setError(crmMessage(cause)) } finally { setBusy(false) }
  }
  const reviewLatest = () => { if (!detail.data) return; const record = detail.data.record; setReviewedEntity(record); setName(entityName(record)); setDescription(String(record.description ?? '')); setError('') }
  const captures = Array.isArray(detail.data?.record.profileCaptureIds) ? detail.data.record.profileCaptureIds.filter((id): id is string => typeof id === 'string') : []
  return <aside className={`crm-entity-inspector${company ? ' is-company' : ''}`} aria-label={company ? 'Organization record' : 'Custom record'}><header>{company && <CompanyPortraitEditor compact company={(detail.data?.record ?? entity) as CrmCompany} disabled={!writer || busy || !detail.data} onChanged={() => { detail.refresh(); onChanged() }} />}<div className="crm-company-identity"><strong>{entityName(detail.data?.record ?? entity)}</strong>{company && !!(detail.data?.record.domain || entity.domain) && <a href={safeProfileUrl('https://' + String(detail.data?.record.domain || entity.domain))} target="_blank" rel="noreferrer">{String(detail.data?.record.domain || entity.domain)}</a>}</div><CrmDeleteButton collection={collection} record={detail.data?.record ?? entity} label={company ? 'Delete company' : 'Delete record'} disabled={!writer || busy || !detail.data} important={(detail.data?.related.companyRoster?.current.length ?? 0) + (detail.data?.related.notes.length ?? 0) + (detail.data?.related.interactions.length ?? 0) > 10} onDeleted={() => { onClose(); onChanged() }} /><button className="crm-icon" onClick={onClose} aria-label="Close record"><X size={19} /></button></header>
    {company && <nav className="crm-entity-tabs crm-company-tabs" aria-label="Organization sections">
      {['Details', 'People', 'Mentions', 'Interactions', 'Notes', 'Tasks'].map(label => <button type="button" key={label} aria-pressed={companyPane === label} onClick={() => setCompanyPane(label)}>{label}</button>)}
    </nav>}
    {company && companyPane==='Mentions' && <CrmMentionPassages kind="company" id={entity.id}/>}
    {company && <div hidden={companyPane !== 'People'}><CompanyProfile company={(detail.data?.record ?? entity) as CrmCompany} roster={detail.data?.related.companyRoster} introductionPaths={detail.data?.related.introductionPaths} onSelect={onSelectPerson} /></div>}
    {company && <>
      <div hidden={companyPane !== 'Interactions'}><CompanyActivity key={entity.id} active={companyPane === 'Interactions'} companyId={entity.id} related={detail.data?.related} writer={writer} onChanged={detail.refresh} kind="interactions" /></div>
      <div hidden={companyPane !== 'Tasks'}><CompanyActivity companyId={entity.id} related={detail.data?.related} writer={writer} onChanged={detail.refresh} kind="tasks" /></div>
    </>}
    <div hidden={company && companyPane !== 'Details'}>
    {company ? <CompanyDetails company={(detail.data?.record ?? entity) as CrmCompany} groups={detail.data?.related.groups ?? []} disabled={!writer || busy || !detail.data} onChanged={() => { detail.refresh(); onChanged() }} onCollectProfile={onCollectProfile} /> : <>
    {stale && <p className="crm-notice" role="status">This record changed while you were editing. Loading the latest details replaces this unsaved form.<button type="button" className="crm-link-button" onClick={reviewLatest}>Review latest details</button></p>}
    <details open><summary>Edit details</summary><form className="crm-form" onSubmit={event => { event.preventDefault(); void save() }}><fieldset disabled={!writer || busy}><label>Name<input value={name} onChange={event => setName(event.target.value)} /></label><label>Description<textarea value={description} onChange={event => setDescription(event.target.value)} /></label><button className="crm-button is-primary" disabled={stale || detail.loading}>Save changes</button></fieldset></form></details>
    </>}
    {!!captures.length && <section className="crm-company-capture-sources"><h3>Captured sources</h3>{captures.map(id => <a key={id} href={`#/people?capture=${encodeURIComponent(id)}`}>View retained profile capture<ArrowUpRight size={12} /></a>)}</section>}
    </div>
    <div className="crm-company-notes" hidden={company && companyPane !== 'Notes'}>{detail.data?.related.notes.map(note => <article key={note.id}>{typeof note.captureSourceId === 'string' ? <a href={'#/library?source=' + encodeURIComponent(note.captureSourceId)}>{note.body} ↗</a> : <CrmRichTextView value={note.body} />}<small>{note.authorName} · {new Date(note.createdAt).toLocaleDateString()}</small><CrmDeleteButton collection="notes" record={note} label="Delete note" disabled={!writer || busy} onChanged={detail.refresh} /></article>)}<form className="crm-form" onSubmit={event => { event.preventDefault(); void save(true) }}><CrmRichText label="Leave a note" value={note} disabled={!writer || busy} onChange={setNote} onSubmit={() => void save(true)} /><button className="crm-button" disabled={!note.trim() || busy || !writer}>Add note</button></form></div>{(error || detail.error) && <p className="crm-error" role="alert">{error || detail.error}</p>}
  </aside>
}

function PersonLink({ id, onSelect }: { id: string; onSelect: (person: CrmPerson) => void }) { const detail = useCrmQuery<CrmDetail | null>(`people/${encodeURIComponent(id)}`, null); return <button className="crm-link-button" disabled={!detail.data} onClick={() => detail.data && onSelect(detail.data.record)}>{detail.data ? personName(detail.data.record) : 'Loading contact…'}<ArrowUpRight size={12} /></button> }
function InteractionWorkspace({ onSelectPerson }: { onSelectPerson: (person: CrmPerson) => void }) { const writer = useRepoStatus(state => state.writer); const [offset, setOffset] = useState(0), interactions = useCrmList('interactions', { limit: 100, offset, sort: JSON.stringify([{ field: 'startAt', direction: 'desc' }]) }); return <section><header className="crm-section-heading"><div><span className="crm-eyebrow">People, in context</span><h2>Interaction timeline</h2><p>Choose a contact’s Calendar action to attach an event, or review event imports from Connections.</p></div></header>{interactions.error && <p className="crm-error" role="alert">{interactions.error}</p>}{!interactions.data.rows.length && <CrmEmpty title="Keep the moments that matter">Your original Folk interaction history has not been retrieved. New events appear here after you select and save them.</CrmEmpty>}<div className="crm-interaction-list">{interactions.data.rows.map((interaction) => <article key={interaction.id}><CalendarBlank size={20} /><div><strong>{interaction.title || 'Interaction'}</strong><p>{interaction.startAt ? new Date(interaction.startAt).toLocaleString() : 'Date unknown'} · {interaction.status === 'cancelled' ? 'Cancelled' : interaction.attendanceConfirmed ? 'Attendance confirmed' : 'Attendance unconfirmed'}</p>{interaction.body && <p>{interaction.body}</p>}<div>{interaction.personIds.slice(0, 12).map((id) => <PersonLink key={id} id={id} onSelect={onSelectPerson} />)}</div><CrmDeleteButton collection="interactions" record={interaction} label="Delete interaction" disabled={!writer} onChanged={interactions.refresh} /></div></article>)}</div><div className="crm-pagination"><span>{interactions.data.total} events</span><button className="crm-button" disabled={!offset} onClick={() => setOffset((old) => Math.max(0, old - 100))}>Previous</button><button className="crm-button" disabled={interactions.data.nextOffset === null} onClick={() => setOffset(interactions.data.nextOffset!)}>Next</button></div></section> }


function RosterCheckbox({ label, checked, disabled, mixed = false, onToggle }: {
  label: string; checked: boolean; disabled: boolean; mixed?: boolean; onToggle: (checked: boolean) => void
}) {
  return <label className="crm-row-check"><input type="checkbox" aria-label={label} checked={checked} disabled={disabled}
    ref={input => { if (input) input.indeterminate = mixed }}
    onChange={event => onToggle(event.currentTarget.checked)}
  /></label>
}
