import { PersonSources } from '../reading/PersonSources.tsx'
import { ActionStatus, IconButton } from '../ui/Controls.tsx'
import { ContactChannelFields } from './ContactChannelFields.tsx'
import { normalizeChannels } from './contactChannels.ts'
import { CrmDeleteButton } from './CrmDeleteButton.tsx'
import { CrmRichText, CrmRichTextView } from './CrmRichText.tsx'
import { CopyEmailButton } from '../workspace/EmailClipboard.tsx'
import { ContactGroupPicker } from './ContactGroupPicker.tsx'
import { employmentStatus } from './affiliationStatus.ts'
import { calendarInteraction, confirmedAttendees } from './calendarDate.ts'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowBendUpLeft, ArrowRight, ArrowSquareOut, At, CalendarDots, Check, CheckCircle, ClockCounterClockwise, EnvelopeSimple, LinkSimple, MapPin, NotePencil, Paperclip, PencilSimple, Phone, PushPin, SpinnerGap, UserCircle, Users, X } from '@phosphor-icons/react'
import { CalendarPicker } from './CrmConnections.tsx'
import { crmAll, crmCommand, crmGet, crmMessage, downloadCrm, enrichPersonOrganizations, personName, useCrmQuery } from './client.ts'
import { CrmAvatar } from './CrmControls.tsx'
import { ProfileMediaPanel, SocialProfileEditor, SocialProfileLinks } from './socialProfiles.tsx'
import { crmRecordLocation } from './recordLocation.ts'
import { WebsiteEnrichment } from './WebsiteEnrichment.tsx'
import { ProfileCaptureAffiliations, type AffiliationEditor } from './ProfileCaptureAffiliations.tsx'
import { PersonAffiliationBoxes } from './PersonAffiliationBoxes.tsx'
import { getStore, getWorldGeneration, isRepoReady, useRepoStatus } from '../data/repo.ts'
import { cleanFileName } from '../data/attachments.ts'
import { Markdown, type MdClasses } from '../hud/markdown.ts'
import { retainCrmCommentFiles, retainCrmPortrait, type CrmCommentAttachment } from './commentMedia.ts'
import { CrmMentionPassages } from './CrmMentionPassages.tsx'
import { RelationshipActivity } from './RelationshipActivity.tsx'
import type { CrmDetail, CrmListResult, OrganizationEnrichmentResult } from './client.ts'
import type { CrmCalendarEvent } from './connectionTypes.ts'
import type { CrmBase, CrmCommand, CrmCompany, CrmEntityRef, CrmField, CrmFieldValue, CrmGroup, CrmJson, CrmMember, CrmNote, CrmPerson, CrmRelationship } from './types.ts'
import './personInspector.css'

export interface PersonInspectorProps { onBrowseAffiliation?: (field: 'almaMater' | 'currentEmployers', name: string) => void; onNearby?: (city: string) => void; onOpenCompany?: (company: CrmCompany) => void; person: CrmPerson; onClose: (removedId?: string) => void; onChanged: () => void; onSelectPerson?: (id: string) => void; onCollectProfile?: () => void }
type EditCommand = Omit<CrmCommand, 'requestId'> & { requestId?: string }
type Tab = 'mentions' | 'activity' | 'details' | 'connections' | 'history'
const tabs: { id: Tab; label: string }[] = [{ id: 'details', label: 'Details' }, { id: 'activity', label: 'Activity' }, { id: 'mentions', label: 'Mentions' }, { id: 'connections', label: 'Connections' }, { id: 'history', label: 'History' }]
const date = (value: number | null) => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Date not recorded'
const textValue = (value: unknown) => typeof value === 'string' ? value : ''
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const plain = (value: string) => {
  if (!/<\/?[a-z][\s\S]*>/i.test(value)) return value
  return new DOMParser().parseFromString(value.replace(/<\/(p|div|li|h[1-6])>|<br\s*\/?>/gi, '\n'), 'text/html').body.textContent?.trim() || ''
}
const safeUrl = (value: string) => { try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '' } catch { return '' } }
const splitLines = (value: string) => [...new Set(value.split(/\n|,/).map(part => part.trim()).filter(Boolean))]
const formatValue = (value: unknown) => value === null || value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2)
const commentMarkdownClasses: MdClasses = { h1: '', h2: '', h3: '', h4: '', h5: '', h6: '', p: '', code: '', pre: '', a: '', ul: '', ol: '', li: '', blockquote: '', hr: '', strong: '', em: '' }

function FieldEditor({ field, saved, members, disabled, onSave }: { field: CrmField; saved?: CrmFieldValue; members: CrmMember[]; disabled: boolean; onSave: (value: CrmJson) => Promise<boolean> }) {
  const [draft, setDraft] = useState(formatValue(saved?.value)), [error, setError] = useState('')
  const labelId = useId(), knownSelect = ['singleSelect', 'select'].includes(field.type), multiple = ['multipleSelect', 'multiSelect'].includes(field.type)
  const selected = Array.isArray(saved?.value) ? saved.value.filter((value): value is string => typeof value === 'string').map(value => field.options.find(option => option.id === value || option.label === value)?.id ?? value) : []
  const selectedOption = field.options.find(option => option.id === saved?.value || option.label === saved?.value)
  const save = async () => {
    setError('')
    let value: CrmJson = draft || null
    if (['number', 'numeric', 'numberField'].includes(field.type)) {
      if (draft.trim() && !Number.isFinite(Number(draft))) { setError('Enter a valid number.'); return }
      value = draft.trim() ? Number(draft) : null
    } else if (['unknown', 'contactField', 'objectField', 'userField'].includes(field.type)) {
      try { value = draft.trim() ? JSON.parse(draft) as CrmJson : null } catch { setError('Keep this value as valid JSON, or clear it.'); return }
    }
    await onSave(value)
  }
  return <div className="crm-person-field"><label id={labelId}>{field.name}<small>{field.type === 'unknown' ? 'Original value · schema unavailable' : field.type.replace(/Field$/, '')}</small></label>
    {knownSelect ? <select aria-labelledby={labelId} disabled={disabled} value={selectedOption?.id ?? textValue(saved?.value)} onChange={event => void onSave(event.target.value || null)}><option value="">Not set</option>{typeof saved?.value === 'string' && !selectedOption && <option value={saved.value}>{saved.value} · original</option>}{field.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select>
      : multiple ? <select aria-labelledby={labelId} disabled={disabled} multiple value={selected} onChange={event => void onSave([...event.target.selectedOptions].map(option => option.value))}>{selected.filter(value => !field.options.some(option => option.id === value)).map(value => <option key={value} value={value}>{value} · original</option>)}{field.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select>
        : field.type === 'userField' && members.length ? <select aria-labelledby={labelId} disabled={disabled} value={textValue(object(Array.isArray(saved?.value) ? saved.value[0] : null).id)} onChange={event => { const member = members.find(member => member.id === event.target.value); void onSave(member ? [{ id: member.id, email: member.email, fullName: member.name }] : null) }}><option value="">Unassigned</option>{members.map(member => <option key={member.id} value={member.id}>{member.name || member.email}</option>)}</select>
          : <div className="crm-person-field-input">{['unknown', 'contactField', 'objectField', 'userField'].includes(field.type) ? <textarea aria-labelledby={labelId} rows={3} disabled={disabled} value={draft} onChange={event => setDraft(event.target.value)} /> : <input aria-labelledby={labelId} type={field.type === 'date' ? 'date' : 'text'} disabled={disabled} value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void save() } }} />}<button type="button" className="crm-person-small-button" disabled={disabled || draft === formatValue(saved?.value)} onClick={() => void save()}>Save</button></div>}
    {error && <small role="alert" className="crm-person-error">{error}</small>}
  </div>
}

/** Source identity scopes component state: changing people never carries a draft into another record. */
export default function PersonInspector(props: PersonInspectorProps) { return <PersonInspectorContent key={props.person.id} {...props} /> }

function PersonInspectorContent({ onBrowseAffiliation, onNearby, onOpenCompany, person, onClose, onChanged, onSelectPerson, onCollectProfile }: PersonInspectorProps) {
  const writer = useRepoStatus(state => state.writer)
  const affiliationEditor = useRef<AffiliationEditor>(null)
  const editTrigger = useRef<HTMLButtonElement | null>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const archived = useRef(false)
  const displayName = useRef<HTMLInputElement>(null)
  const query = useCrmQuery<CrmDetail | null>(`people/${encodeURIComponent(person.id)}`, null)
  const current = query.data?.record ?? person, related = query.data?.related
  const [chosenTab, setTab] = useState<Tab | null>(() => new URLSearchParams(location.hash.split('?')[1]).get('pane') === 'mentions' ? 'mentions' : null), [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [editing, setEditing] = useState(false), [profile, setProfile] = useState({ fullName: '', firstName: '', lastName: '', jobTitle: '', description: '', location: '', emails: '', phones: '', urls: '', tags: '' })
  const [comment, setComment] = useState(''), [visibility, setVisibility] = useState('private'), [replyTo, setReplyTo] = useState<CrmNote | null>(null), [editingNote, setEditingNote] = useState<CrmNote | null>(null), [calendarOpen, setCalendarOpen] = useState(false), [taskTitle, setTaskTitle] = useState(''), [taskDate, setTaskDate] = useState(''), [taskAssignee, setTaskAssignee] = useState(''), [taskRecurrence, setTaskRecurrence] = useState(''), [interactionOpen, setInteractionOpen] = useState(false), [interactionTitle, setInteractionTitle] = useState(''), [interactionBody, setInteractionBody] = useState(''), [interactionType, setInteractionType] = useState('meeting'), [interactionAt, setInteractionAt] = useState('')
  const [pendingAttachments, setPendingAttachments] = useState<CrmCommentAttachment[]>([]), [removedAttachments, setRemovedAttachments] = useState<string[]>([]), [mentionIds, setMentionIds] = useState<string[]>([]), [uploading, setUploading] = useState(false)
  const [groupPickerOpen, setGroupPickerOpen] = useState(false)
  const [groups, setGroups] = useState<CrmGroup[]>([]), [members, setMembers] = useState<CrmMember[]>([]), [addGroup, setAddGroup] = useState(''), [search, setSearch] = useState(''), [searchRows, setSearchRows] = useState<CrmPerson[]>([]), [searchBusy, setSearchBusy] = useState(false), [targets, setTargets] = useState<Map<string, CrmPerson | CrmCompany>>(new Map()), [targetId, setTargetId] = useState(''), [relation, setRelation] = useState('knows'), [context, setContext] = useState(''), [editingRelation, setEditingRelation] = useState<CrmRelationship | null>(null), [mergePerson, setMergePerson] = useState<CrmPerson | null>(null), [mergeConsent, setMergeConsent] = useState(false)
  const rootRef = useRef<HTMLDialogElement>(null), closeRef = useRef<HTMLButtonElement>(null), composerRef = useRef<{ focus: () => void } | null>(null), fileInput = useRef<HTMLInputElement>(null), portraitInput = useRef<HTMLInputElement>(null), busyRef = useRef(false), uploadRef = useRef(false), alive = useRef(true), pendingRequests = useRef(new Map<string, string>()), commentId = useRef(crypto.randomUUID()), headingId = useId(), tabPanelId = useId()
  const bio = current.description ? plain(current.description) : ''
  const organizationRun = useRef<{ id: string; offset: number; results: Map<string, OrganizationEnrichmentResult> } | null>(null)
  const [organizationNotice, setOrganizationNotice] = useState('')
  const needsOrganizations = related && (
    [...related.companies, ...(related.affiliationOrganizations || [])].some(company => !company.description.trim() || !company.domain || !company.logoAssetId) ||
    current.affiliations?.some(row => !row.organizationId && row.organization.trim())
  )
  const bioIntro = bio.length > 450 ? bio.slice(0, 440).replace(/\s+\S*$/, '').trimEnd() : bio
  const bioRest = bio.slice(bioIntro.length).trimStart()
  const hasBackground = current.description || current.jobTitle || current.affiliations?.length || current.companyIds.length
  const logRequested = new URLSearchParams(location.hash.split('?')[1]).get('action') === 'log-interaction'
  useEffect(() => { if (logRequested) { setTab('activity'); setInteractionOpen(true) } }, [logRequested, person.id])
  const tab = chosenTab ?? (hasBackground ? 'details' : 'activity')
  const reportedLocation = crmRecordLocation(current)
  const currentRoles = (current.affiliations ?? []).filter(row => row.kind === 'employment' && employmentStatus(row) === 'current')
  const currentEmployers = [...new Set(currentRoles.map(row => row.organization))]
  const headline = current.jobTitle || [...new Set(currentRoles.filter(row => row.role).map(row => row.role + ' at ' + row.organization))].join(' · ')
  const headerTitle = [headline, ...currentEmployers.filter(org => !headline.toLowerCase().includes(org.toLowerCase()))].filter(Boolean).join(' · ')
  const entity: CrmEntityRef = { type: 'person', id: current.id }
  function closeArchivedContact() { archived.current = true; onClose(current.id) }
  useEffect(() => {
    alive.current = true
    const previous = document.activeElement
    const dialog = rootRef.current
    const workspace = dialog?.closest('.crm-workspace')
    const navigation = workspace?.querySelector('.crm-nav')
    const priorRow = previous?.closest('tr[data-entity-id]')
    const priorId = priorRow?.getAttribute('data-entity-id')
    const priorIndex = Number(priorRow?.getAttribute('aria-rowindex'))
    function positionInspector() {
      if (!dialog) return
      const width = (workspace?.clientWidth ?? 0) - (navigation?.getBoundingClientRect().width ?? 0)
      const mode = width >= 960 ? 'dock' : 'modal'
      if (dialog.open && dialog.dataset.mode === mode) return
      const focused = dialog.contains(document.activeElement) ? document.activeElement as HTMLElement : null
      if (dialog.open) dialog.close()
      dialog.dataset.mode = mode
      dialog.setAttribute('aria-modal', String(mode === 'modal'))
      if (mode === 'modal' && typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
      focused?.focus({ preventScroll: true })
    }
    positionInspector()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(positionInspector) : null
    if (workspace) observer?.observe(workspace)
    if (navigation) observer?.observe(navigation)
    closeRef.current?.focus()
    const controller = new AbortController()
    void Promise.all([crmAll('groups', controller.signal), crmAll('members', controller.signal)]).then(([nextGroups, nextMembers]) => { if (alive.current) { setGroups(nextGroups); setMembers(nextMembers) } }).catch(cause => { if (!controller.signal.aborted && alive.current) setError(crmMessage(cause)) })
    return () => {
      alive.current = false
      observer?.disconnect()
      controller.abort()
      if (dialog && typeof dialog.close === 'function') dialog.close()
      if (archived.current) return
      // A dock can be replaced by clicking another roster row. Keep that new
      // invoker focused so its inspector captures the correct return target.
      const nextFocus = document.activeElement
      if (nextFocus instanceof HTMLElement && nextFocus !== document.body && nextFocus.isConnected && !dialog?.contains(nextFocus)) return
      if (previous instanceof HTMLElement && previous.isConnected && (!priorId || previous.closest('tr')?.dataset.entityId === priorId)) {
        previous.focus({ preventScroll: true })
      } else if (priorId && workspace?.isConnected) {
        const visibleRows = [...workspace.querySelectorAll<HTMLTableRowElement>('tr[data-entity-id]')]
        const neighbor = visibleRows.find(row => row.dataset.entityId === priorId)
          ?? visibleRows.find(row => Number(row.getAttribute('aria-rowindex')) >= priorIndex)
          ?? visibleRows.at(-1)
        const focusTarget = neighbor?.querySelector<HTMLButtonElement>('.crm-person-cell')
          ?? workspace.querySelector<HTMLInputElement>('[aria-label="Search contacts"]')
        focusTarget?.focus({ preventScroll: true })
      }
    }
  }, [])
  useEffect(() => {
    if (!search.trim()) { setSearchRows([]); return }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setSearchBusy(true)
      void crmGet<CrmListResult<CrmPerson>>(`people?q=${encodeURIComponent(search.trim())}&limit=30`, { signal: controller.signal }).then(page => { if (!controller.signal.aborted) setSearchRows(page.rows.filter(row => row.id !== person.id)) }).catch(cause => { if (!controller.signal.aborted) setError(crmMessage(cause)) }).finally(() => { if (!controller.signal.aborted) setSearchBusy(false) })
    }, 180)
    return () => { clearTimeout(timer); controller.abort() }
  }, [search, person.id])
  useEffect(() => {
    if (tab !== 'connections' || !related) return
    const refs = related.relationships.flatMap(edge => [edge.from, edge.to]).filter(ref => ref.id !== person.id)
    const distinct = [...new Map(refs.map(ref => [ref.id, ref])).values()]
    const controller = new AbortController()
    void Promise.allSettled(distinct.map(ref => crmGet<CrmDetail<CrmPerson | CrmCompany>>(`${ref.type === 'person' ? 'people' : ref.type === 'company' ? 'companies' : 'objects'}/${encodeURIComponent(ref.id)}`, { signal: controller.signal }))).then(results => {
      if (controller.signal.aborted) return
      setTargets(new Map(results.flatMap(result => result.status === 'fulfilled' ? [[result.value.record.id, result.value.record] as const] : [])))
    })
    return () => controller.abort()
  }, [tab, related, person.id])
  const run = async (key: string, input: EditCommand, message = 'Saved locally.') => {
    if (!writer) { setError('This window is read only. Open the writer window to edit this contact.'); return false }
    if (busyRef.current) return false
    busyRef.current = true; setBusy(key); setError(''); setNotice('')
    const signature = JSON.stringify(input)
    const requestId = pendingRequests.current.get(signature) ?? crypto.randomUUID()
    pendingRequests.current.set(signature, requestId)
    try {
      await crmCommand({ ...input, requestId })
      pendingRequests.current.delete(signature)
      if (!alive.current) return true
      setNotice(message); onChanged(); query.refresh()
      return true
    } catch (cause) { if (alive.current) setError(crmMessage(cause)); return false }
    finally { busyRef.current = false; if (alive.current) setBusy('') }
  }
  const enrichOrganizations = async () => {
    if (!writer || busyRef.current || uploadRef.current) return
    const pass = organizationRun.current ?? { id: crypto.randomUUID(), offset: 0, results: new Map<string, OrganizationEnrichmentResult>() }
    organizationRun.current = pass
    busyRef.current = true; setBusy('organizations'); setOrganizationNotice('Checking linked organizations…'); setError(''); setNotice('')
    try {
      while (alive.current) {
        const page = await enrichPersonOrganizations(current.id, pass.id, pass.offset)
        if (!alive.current) return
        for (const item of page.results) pass.results.set(item.id, item)
        if (page.nextOffset === null) break
        if (!Number.isSafeInteger(page.nextOffset) || page.nextOffset <= pass.offset) throw new Error('The organization list changed. Refresh the contact and try again.')
        pass.offset = page.nextOffset
        setOrganizationNotice(`Checked ${pass.results.size} of ${page.total} organizations…`)
      }
      const results = [...pass.results.values()], updated = results.filter(item => item.status === 'updated').length
      const unresolved = results.filter(item => item.status === 'unresolved')
      const summary = results.length ? `Checked ${results.length} organization${results.length === 1 ? '' : 's'}. ${updated} updated.` : 'No linked organizations were available to check.'
      const remaining = unresolved.length ? ` No new details found for ${unresolved.map(item => item.name).join(', ')}.` : ''
      setOrganizationNotice(summary + remaining)
      organizationRun.current = null
      onChanged(); query.refresh()
    } catch (cause) {
      if (alive.current) { setError(crmMessage(cause)); setOrganizationNotice('Organization lookup interrupted. Retry to continue.'); query.refresh() }
    } finally {
      busyRef.current = false
      if (alive.current) setBusy('')
    }
  }
  const update = (collection: CrmCommand['collection'], record: CrmBase, patch: Record<string, unknown>, key: string, message?: string) => run(key, { operation: 'update', collection, id: record.id, expectedRecordRevision: record.revision, patch }, message)
  const saveComment = async () => {
    if (!comment.trim() || uploading) return
    const existing = editingNote?.attachmentAssetIds.filter(id => !removedAttachments.includes(id)) ?? []
    const attachments = [...(Array.isArray(editingNote?.attachments) ? editingNote.attachments.filter(item => !removedAttachments.includes(textValue(object(item).assetId))) : []), ...pendingAttachments]
    const patch = { body: comment, bodyFormat: 'markdown', visibility, mentionIds, attachmentAssetIds: [...new Set([...existing, ...pendingAttachments.map(item => item.assetId)])], attachments }
    const ok = editingNote ? await update('notes', editingNote, patch, 'comment', 'Comment updated.') : await run('comment', { operation: 'comment', record: { ...patch, id: commentId.current, entityRefs: [entity], authorName: 'You', parentId: replyTo?.id ?? null, pinned: false } }, replyTo ? 'Reply saved.' : 'Comment saved.')
    if (ok && alive.current) { setComment(''); setReplyTo(null); setEditingNote(null); setPendingAttachments([]); setRemovedAttachments([]); setMentionIds([]); commentId.current = crypto.randomUUID() }
  }
  const addAttachments = async (files: File[]) => {
    if (!writer || uploadRef.current || busyRef.current || !files.length) return
    if (pendingAttachments.length + files.length > 8 || pendingAttachments.reduce((total, item) => total + item.bytes, 0) + files.reduce((total, item) => total + item.size, 0) > 128 * 1024 * 1024) { setError('Add up to 8 attachments and 128 MiB in total to one comment.'); return }
    uploadRef.current = true; setUploading(true); setError('')
    try { const retained = await retainCrmCommentFiles(files, { shouldWrite: () => alive.current }); if (alive.current) setPendingAttachments(previous => [...new Map([...previous, ...retained].map(item => [item.assetId, item])).values()]) }
    catch (cause) { if (alive.current) setError(crmMessage(cause)) }
    finally { uploadRef.current = false; if (alive.current) setUploading(false) }
  }
  useEffect(() => {
    if (editing) {
      displayName.current?.focus()
    } else if (editTrigger.current) {
      const target = editTrigger.current.isConnected ? editTrigger.current : editButton.current
      target?.focus({ preventScroll: true })
      editTrigger.current = null
    }
  }, [editing])
  const beginEdit = (event: React.MouseEvent<HTMLButtonElement>) => {
    editTrigger.current = event.currentTarget
    setProfile({ fullName: current.fullName, firstName: current.firstName, lastName: current.lastName, jobTitle: current.jobTitle, description: current.description, location: current.location, emails: current.emails.join('\n'), phones: current.phones.join('\n'), urls: current.urls.join('\n'), tags: current.tags.join(', ') }); setEditing(true); setTab('details') }
  const changePortrait = async (file: File | undefined) => {
    if (!file || !writer || uploadRef.current || busyRef.current) return
    uploadRef.current = true; setUploading(true); setError('')
    try {
      const portrait = await retainCrmPortrait(file, { shouldWrite: () => alive.current })
      if (alive.current) await update('people', current, { avatarAssetId: portrait.assetId, portraitOriginal: portrait, portraitSource: null }, 'portrait', 'Portrait saved. The original is retained locally.')
    } catch (cause) { if (alive.current) setError(crmMessage(cause)) }
    finally { uploadRef.current = false; if (alive.current) setUploading(false) }
  }
  const enrichmentBrief = () => {
    downloadCrm(`Worldview-enrichment-${current.id}.json`, {
      format: 'worldview-enrichment-brief.v1',
      instructions: 'Research this selected contact. Return JSON with the proposals array below, an explicit patch, evidence URLs and explanation. Keep targetId and expectedRecordRevision unchanged. Include only supported, evidenced values. Worldview stages proposals for review; this file does not apply edits.',
      contact: { id: current.id, fullName: current.fullName, firstName: current.firstName, lastName: current.lastName, emails: current.emails, urls: current.urls, jobTitle: current.jobTitle, description: current.description, location: current.location, companies: related?.companies.map(company => ({ id: company.id, name: company.name })) ?? [] },
      allowedProfileFields: ['fullName', 'firstName', 'lastName', 'emails', 'phones', 'urls', 'jobTitle', 'description', 'location', 'tags'],
      proposals: [{ collection: 'people', targetId: current.id, expectedRecordRevision: current.revision, patch: {}, evidence: [{ label: 'Replace with the supporting source title', url: 'https://example.com/replace-with-source' }], explanation: 'Explain the supported changes here.' }],
    })
    setNotice('Enrichment brief downloaded. Return your assistant’s JSON in Review → Upload proposals.')
  }
  const downloadAttachment = async (id: string, name = id) => {
    try {
      if (!isRepoReady()) throw new Error('Open your local workspace first.')
      const store = getStore(), generation = getWorldGeneration(), blob = await store.getBlob(id)
      if (!blob) throw new Error('This original attachment is unavailable locally.')
      if (!alive.current || !isRepoReady() || store !== getStore() || generation !== getWorldGeneration()) return
      const url = URL.createObjectURL(blob), anchor = document.createElement('a')
      anchor.href = url; anchor.download = cleanFileName(name, 'Attachment'); anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (cause) { if (alive.current) setError(crmMessage(cause)) }
  }
  const logCalendar = async (event: CrmCalendarEvent) => {
    const ok = await run('calendar', { operation: 'log_calendar', record: { title: event.title, type: 'calendar', status: event.status === 'cancelled' ? 'cancelled' : 'scheduled', body: event.body, personIds: [current.id], companyIds: [], startAt: event.startAt, endAt: event.endAt, occurredAt: event.startAt !== null && event.startAt <= Date.now() ? event.startAt : null, timezone: event.timezone, allDay: event.allDay, attendanceConfirmed: false, sourceRefs: [{ provider: 'google-calendar', accountId: event.accountId, externalId: `${event.calendarId}:${event.id}`, observedAt: Date.now(), ...(event.htmlLink ? { url: event.htmlLink } : {}) }], raw: event.raw, calendarEventId: event.id, calendarId: event.calendarId } }, 'Calendar interaction added. Attendance remains unconfirmed.')
    if (!ok) throw new Error('The event could not be saved. See the contact error and try again.')
  }
  const orderedNotes = useMemo(() => [...(related?.notes ?? [])].filter(note => !note.archivedAt).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt), [related?.notes])
  const noteIds = new Set(orderedNotes.map(note => note.id))
  const rootNotes = orderedNotes.filter(note => !note.parentId || !noteIds.has(note.parentId))
  const children = (id: string) => orderedNotes.filter(note => note.parentId === id)
  const linkedGroups = new Set(related?.memberships.filter(membership => !membership.archivedAt).map(membership => membership.groupId) ?? [])
  const targetLabel = (ref: CrmEntityRef) => { const record = targets.get(ref.id) ?? related?.companies.find(company => company.id === ref.id); return record ? 'fullName' in record ? personName(record as CrmPerson) : (record as CrmCompany).name : `${ref.type === 'company' ? 'Company' : 'Contact'} · ${ref.id.slice(-6)}` }
  const relationSubmit = async () => {
    const patch = { relation: relation.trim(), context, confirmed: true }
    const ok = editingRelation ? await update('relationships', editingRelation, patch, 'relationship', 'Connection updated.') : await run('relationship', { operation: 'create', collection: 'relationships', record: { ...patch, from: entity, to: { type: 'person', id: targetId }, evidence: [{ label: 'Added by you', excerpt: context }] } }, 'Connection added.')
    if (ok) { setTargetId(''); setRelation('knows'); setContext(''); setSearch(''); setEditingRelation(null) }
  }
  const renderNote = (note: CrmNote, depth = 0, ancestors = new Set<string>()): React.ReactNode => {
    if (depth > 12 || ancestors.has(note.id)) return null
    const next = new Set(ancestors).add(note.id)
    return <article className={`crm-person-note ${note.pinned ? 'is-pinned' : ''} ${depth ? 'is-reply' : ''}`} key={note.id}>
      <header><span className="crm-person-note-avatar"><UserCircle size={20} /></span><div><strong>{note.authorName || 'Original author unavailable'}</strong><small>{date(note.createdAt)} · {textValue(note.visibility) || 'Visibility not recorded'}{note.pinned ? ' · Pinned' : ''}</small></div><button type="button" className="crm-person-icon" disabled={!writer || !!busy} aria-label={note.pinned ? 'Unpin comment' : 'Pin comment'} onClick={() => void update('notes', note, { pinned: !note.pinned }, `pin:${note.id}`)}><PushPin size={15} weight={note.pinned ? 'fill' : 'regular'} /></button></header>
      {typeof note.captureSourceId === 'string' ? <a href={'#/library?source=' + encodeURIComponent(note.captureSourceId)}>{note.body} ↗</a> : note.bodyFormat === 'markdown' ? <Markdown source={note.body} classes={commentMarkdownClasses} className="crm-person-note-markdown" /> : <p>{plain(note.body)}</p>}{!!note.mentionIds.length && <div className="crm-person-mentions">{note.mentionIds.map(id => <span key={id}>@{members.find(member => member.id === id)?.name || 'Original mention'}</span>)}</div>}<div className="crm-person-note-actions"><button type="button" disabled={!writer || !!busy} onClick={() => { setReplyTo(note); setEditingNote(null); setComment(''); setMentionIds([]); setRemovedAttachments([]); composerRef.current?.focus() }}><ArrowBendUpLeft size={13} />Reply</button><button type="button" disabled={!writer || !!busy} onClick={() => { setEditingNote(note); setReplyTo(null); setComment(note.bodyFormat === 'markdown' ? note.body : plain(note.body)); setMentionIds([...note.mentionIds]); setRemovedAttachments([]); setVisibility(textValue(note.visibility) || 'private'); composerRef.current?.focus() }}>Edit</button><CrmDeleteButton collection="notes" record={note} label="Delete comment" disabled={!writer || !!busy} onChanged={query.refresh} /></div>
      {note.attachmentAssetIds.map(id => <button type="button" className="crm-person-text-button crm-person-attachment" key={id} onClick={() => void downloadAttachment(id, textValue(object(Array.isArray(note.attachments) ? note.attachments.find(item => object(item).assetId === id) : null).name) || id)}>{textValue(object(Array.isArray(note.attachments) ? note.attachments.find(item => object(item).assetId === id) : null).name) || 'Download attachment'} <ArrowSquareOut size={12} /></button>)}
      {children(note.id).map(child => renderNote(child, depth + 1, next))}
    </article>
  }
  return <dialog ref={rootRef} className="crm-person-inspector" aria-labelledby={headingId} onCancel={event => { event.preventDefault(); if (calendarOpen) setCalendarOpen(false); else if (editing) setEditing(false); else onClose() }} onKeyDown={event => {
    if (calendarOpen || event.defaultPrevented || event.isPropagationStopped() || (event.target as Element).closest('dialog') !== rootRef.current) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (editing) setEditing(false); else onClose() }
    if (event.key === 'Tab' && rootRef.current?.dataset.mode === 'modal') { const focusable = [...(rootRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[contenteditable="true"],[tabindex="0"]') ?? [])].filter(element => element.getClientRects().length > 0); const first = focusable[0], last = focusable.at(-1); if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() } }
  }}>
    <div className="crm-person-topbar"><span><Users size={14} />Contact</span><IconButton ref={closeRef} variant="quiet" label="Close contact" onClick={() => onClose()}><X size={16} /></IconButton></div>
    <header className="crm-person-heading"><div className="crm-person-portrait" aria-hidden="true">{current.avatarAssetId ? <CrmAvatar name={personName(current)} assetId={current.avatarAssetId} size={76} /> : <CrmAvatar name={personName(current)} size={76} />}</div><div><h2 id={headingId}>{personName(current)}</h2>{headerTitle && <p>{headerTitle}</p>}{reportedLocation && <small><MapPin size={12} />{onNearby ? <button className="crm-link-button" onClick={() => onNearby(reportedLocation)}>{reportedLocation} · People nearby</button> : reportedLocation}</small>}</div><button type="button" ref={editButton} className="crm-person-icon" aria-label="Edit contact" disabled={!writer || !!busy} onClick={beginEdit}><PencilSimple size={18} /></button><CrmDeleteButton collection="people" record={current} label="Delete contact" disabled={!writer || !!busy} important={(related?.notes.length ?? 0) + (related?.interactions.length ?? 0) + (related?.relationships.length ?? 0) > 10} onDeleted={() => { onChanged(); closeArchivedContact() }} /></header>
    <div className="crm-person-shortcuts"><a href={'#/profiles?file='+encodeURIComponent('crm:'+current.id)}><NotePencil size={14} />Name file</a><button type="button" disabled={!writer || !!busy} onClick={() => { setGroupPickerOpen(value => !value); requestAnimationFrame(() => rootRef.current?.querySelector('.crm-contact-group-picker')?.scrollIntoView({ block: 'nearest' })) }}><Users size={14} />Groups · {linkedGroups.size}</button>{current.emails[0] && <CopyEmailButton address={current.emails[0]} />}{current.phones[0] && <a href={`tel:${current.phones[0].replace(/[^+\d]/g, '')}`}><Phone size={14} />Call</a>}<button type="button" onClick={() => setCalendarOpen(true)} disabled={!writer || !!busy}><CalendarDots size={14} />From calendar</button></div>
    <input ref={portraitInput} hidden type="file" aria-label="Contact portrait file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" onChange={event => { const chosen = event.target.files?.[0]; event.target.value = ''; void changePortrait(chosen) }} />
    <SocialProfileLinks urls={current.urls} compact />
    <div className="crm-person-tabs" role="tablist" aria-label="Contact sections" onKeyDown={event => { if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return; event.preventDefault(); const next = tabs[(tabs.findIndex(item => item.id === tab) + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]; setTab(next.id); rootRef.current?.querySelector<HTMLButtonElement>(`[data-person-tab="${next.id}"]`)?.focus() }}>{tabs.map(item => <button key={item.id} type="button" role="tab" data-person-tab={item.id} id={`${tabPanelId}-${item.id}`} aria-controls={tabPanelId} aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} onClick={() => setTab(item.id)}>{item.label}{item.id === 'connections' && !!related?.relationships.length && <span>{related.relationships.length}</span>}</button>)}</div>
    <ActionStatus className="crm-person-feedback">{uploading ? <span><SpinnerGap size={13} className="crm-person-spin" />Retaining original files…</span> : busy ? <span><SpinnerGap size={13} className="crm-person-spin" />Saving…</span> : notice ? <span><CheckCircle size={13} />{notice}</span> : query.loading ? <span>Loading saved context…</span> : <span>Saved on your Mac</span>}</ActionStatus>
    {(error || query.error) && <div className="crm-person-error" role="alert">{error || query.error}<button type="button" onClick={() => query.refresh()}>Refresh saved record</button></div>}
    <div className="crm-person-scroll" role="tabpanel" id={tabPanelId} aria-labelledby={`${tabPanelId}-${tab}`}>
      {groupPickerOpen && <ContactGroupPicker groups={groups} memberships={linkedGroups} disabled={!writer || !!busy} onClose={() => setGroupPickerOpen(false)} onAdd={ids => run('groups', { operation: 'memberships_add', groupIds: ids, entity }, `Added to ${ids.length} ${ids.length === 1 ? 'group' : 'groups'}. Existing memberships were kept.`)} />}
      {!writer && <p className="crm-person-help">Read only in this window. Your saved contact context is available below.</p>}
      {tab === 'details' && <>
        <WebsiteEnrichment name={personName(current)} type="person" targetId={current.id} initialUrl={current.urls.find(url => !/linkedin\.com/i.test(url)) ?? current.urls[0]} disabled={!writer || !!busy} onSaved={() => { query.refresh(); onChanged() }} />
        {!editing && <PersonAffiliationBoxes onAdd={kind => affiliationEditor.current?.add(kind)} suggestions={related?.educationSuggestions} onReview={(suggestion, decision) =>
          void run('school-review', { operation: 'review_education', id: current.id, expectedRecordRevision: current.revision, suggestionId: suggestion.id, decision }, decision === 'confirm' ? 'School added.' : 'School suggestion dismissed.')} disabled={!writer || !!busy} onRemove={(kind, entry) => {
          const affiliations = (current.affiliations ?? []).filter(role => !(role.kind === kind && (kind !== 'employment' || employmentStatus(role) === 'current') && (role.organizationId && entry.id ? role.organizationId === entry.id : role.organization.trim().toLowerCase() === entry.name.trim().toLowerCase())))
          void run('remove-organization', { operation: 'update', collection: 'people', id: current.id, expectedRecordRevision: current.revision, patch: { affiliations, companyIds: kind === 'employment' ? current.companyIds.filter(id => id !== entry.id) : current.companyIds } }, 'Removed from this contact. The company record is still saved.')
        }} onBrowse={onBrowseAffiliation} affiliations={current.affiliations} organizations={related?.affiliationOrganizations} companies={related?.companies} onOpen={onOpenCompany} />}
        {!editing && bio && <section className="crm-person-section"><header><h3>About</h3><button type="button" className="crm-person-text-button" disabled={!writer || !!busy || uploading} onClick={beginEdit}>Edit bio</button></header><p className="crm-person-bio">{bioIntro}{bioRest && '…'}</p>{bioRest && <details className="crm-person-bio-more"><summary>Read full bio</summary><p className="crm-person-bio">{bioRest}</p></details>}</section>}
        {!editing && <ProfileCaptureAffiliations editorRef={affiliationEditor} onOpenCompany={onOpenCompany} organizations={related?.affiliationOrganizations} linkedCompanies={related?.companies} jobTitle={current.jobTitle} affiliations={current.affiliations} revision={current.revision} disabled={!writer || !!busy || uploading} onCollect={onCollectProfile}
          onEnrichOrganizations={needsOrganizations ? enrichOrganizations : undefined} enrichmentNotice={organizationNotice}
          onSave={(next, revision) => run('affiliations', { operation: 'update', collection: 'people', id: current.id, expectedRecordRevision: revision, patch: { affiliations: next, companyIds: [...new Set([...current.companyIds.filter(id => !(current.affiliations ?? []).some(role => role.kind === 'employment' && role.organizationId === id) || next.some(role => role.kind === 'employment' && employmentStatus(role) === 'current' && role.organizationId === id)), ...next.flatMap(role => role.kind === 'employment' && employmentStatus(role) === 'current' && role.organizationId ? [role.organizationId] : [])])] } }, 'Education, work and affiliations saved.')} />}
      </>}
      <fieldset className="crm-person-edit-scope" disabled={!writer || !!busy || uploading}>
      {tab === 'activity' && <>
        <PersonSources key={current.id} name={personName(current)} />
        <RelationshipActivity person={current} onSelectPerson={onSelectPerson} tasks={related?.tasks ?? []} disabled={!writer || !!busy || !related}
          saveContext={text => update('people', current, { connectionContext: text }, 'connection-context', 'Relationship context saved.')}
          followUp={() => { const due = new Date(); due.setDate(due.getDate() + 7); due.setHours(9, 0, 0, 0); return run('follow-up', { operation: 'create', collection: 'tasks', record: { title: 'Follow up with ' + personName(current), dueAt: due.getTime(), entityRefs: [entity] } }, 'Follow-up added to Tasks.') }} />
        {!!related?.documents?.length && <section className="crm-person-linked-documents"><header><NotePencil size={17} /><strong>Files mentioning {personName(current)}</strong></header>{related.documents.map(doc => <a key={doc.id} href={'#/write?doc=' + encodeURIComponent(doc.id)}><span>{doc.title}</span><ArrowSquareOut size={14} /></a>)}</section>}<section className="crm-person-composer"><header><NotePencil size={17} /><strong>{editingNote ? 'Edit your comment' : replyTo ? `Reply to ${replyTo.authorName || 'the original comment'}` : 'Keep the context'}</strong>{(editingNote || replyTo) && <button type="button" className="crm-person-icon" aria-label="Cancel comment edit or reply" onClick={() => { setEditingNote(null); setReplyTo(null); setComment(''); commentId.current = crypto.randomUUID() }}><X size={14} /></button>}</header><CrmRichText focusRef={composerRef} label={editingNote ? 'Edit comment' : 'Comment'} value={comment} onChange={setComment} onSubmit={() => void saveComment()} disabled={!writer || !!busy} /><div className="crm-person-composer-tools"><button type="button" className="crm-person-icon" aria-label="Attach original files to comment" onClick={() => fileInput.current?.click()}><Paperclip size={16} /></button><input ref={fileInput} type="file" multiple hidden aria-label="Comment attachment files" onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void addAttachments(files) }} /><label className="crm-person-mention-select"><At size={14} /><select aria-label="Mention a workspace member" value="" onChange={event => { const member = members.find(member => member.id === event.target.value); if (!member) return; setMentionIds(previous => [...new Set([...previous, member.id])]); setComment(previous => previous + ` @${member.name || member.email} `) }}><option value="">Mention</option>{members.map(member => <option key={member.id} value={member.id}>{member.name || member.email}</option>)}</select></label><small>Attachments · local mentions</small></div>{!!mentionIds.length && <div className="crm-person-mentions">{mentionIds.map(id => <span key={id}>@{members.find(member => member.id === id)?.name || 'Original mention'}<button type="button" aria-label={`Remove mention ${members.find(member => member.id === id)?.name || id}`} onClick={() => setMentionIds(previous => previous.filter(value => value !== id))}><X size={11} /></button></span>)}</div>}{(pendingAttachments.length > 0 || !!editingNote?.attachmentAssetIds.length) && <div className="crm-person-pending-files">{editingNote?.attachmentAssetIds.filter(id => !removedAttachments.includes(id)).map(id => <div key={id}><Paperclip size={13} /><span>{textValue(object(Array.isArray(editingNote.attachments) ? editingNote.attachments.find(item => object(item).assetId === id) : null).name) || 'Retained attachment'}</span><button type="button" className="crm-person-icon" aria-label={`Remove existing attachment ${id}`} onClick={() => setRemovedAttachments(previous => [...previous, id])}><X size={12} /></button></div>)}{pendingAttachments.map(attachment => <div key={attachment.assetId}><Paperclip size={13} /><span>{attachment.name}<small>{Math.max(1, Math.ceil(attachment.bytes / 1024))} KiB · original retained</small></span><button type="button" className="crm-person-icon" aria-label={`Remove attachment ${attachment.name}`} onClick={() => setPendingAttachments(previous => previous.filter(item => item.assetId !== attachment.assetId))}><X size={12} /></button></div>)}</div>}<footer><select aria-label="Comment visibility" value={visibility} disabled={!writer || !!busy} onChange={event => setVisibility(event.target.value)}><option value="private">Private</option><option value="public">Workspace</option></select><span>⌘ / Ctrl + Enter</span><button type="button" className="crm-person-primary" disabled={!writer || !!busy || !comment.trim()} onClick={() => void saveComment()}>{busy === 'comment' ? 'Saving…' : editingNote ? 'Save edit' : replyTo ? 'Save reply' : 'Add comment'}<ArrowRight size={14} /></button></footer></section>
        <section className="crm-person-section"><header><h3>Follow through</h3><span>{related?.tasks.filter(task => !task.completedAt).length ?? 0} open</span></header><form className="crm-person-task-form" onSubmit={event => { event.preventDefault(); void run('task', { operation: 'create', collection: 'tasks', record: { title: taskTitle.trim(), body: '', entityRefs: [entity], dueAt: taskDate ? new Date(`${taskDate}T12:00:00`).getTime() : null, completedAt: null, assigneeId: taskAssignee || null, assigneeIds: taskAssignee ? [taskAssignee] : [], recurrenceFrequency: taskRecurrence || null, isPublic: false } }, 'Task added.').then(ok => { if (ok) { setTaskTitle(''); setTaskDate('') } }) }}><input aria-label="New task" value={taskTitle} onChange={event => setTaskTitle(event.target.value)} placeholder="Remember to follow up…" required /><div><input aria-label="Task due date" type="date" value={taskDate} onChange={event => setTaskDate(event.target.value)} /><select aria-label="Task assignee" value={taskAssignee} onChange={event => setTaskAssignee(event.target.value)}><option value="">Unassigned</option>{members.map(member => <option key={member.id} value={member.id}>{member.name || member.email}</option>)}</select><select aria-label="Task recurrence" value={taskRecurrence} onChange={event => setTaskRecurrence(event.target.value)}><option value="">No repeat</option>{['weekday', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'].map(frequency => <option key={frequency} value={frequency}>{frequency}</option>)}</select><button type="submit" className="crm-person-small-button" disabled={!writer || !!busy || !taskTitle.trim()}>Add</button></div></form><div className="crm-person-tasks">{related?.tasks.filter(task => !task.archivedAt).sort((a, b) => Number(!!a.completedAt) - Number(!!b.completedAt) || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity)).map(task => <div className={task.completedAt ? 'is-complete' : ''} key={task.id}><button type="button" className="crm-person-task-check" aria-label={`${task.completedAt ? 'Reopen' : 'Complete'} task: ${task.title}`} disabled={!writer || !!busy} onClick={() => void run(`task:${task.id}`, { operation: 'complete_task', id: task.id, expectedRecordRevision: task.revision, completed: !task.completedAt }, task.completedAt ? 'Task reopened.' : 'Task completed.')}><Check size={13} /></button><div><strong>{task.title}</strong><small>{task.completedAt ? `Completed ${date(task.completedAt)}` : task.dueAt ? date(task.dueAt) : 'No due date'}{task.recurrenceFrequency ? ` · ${String(task.recurrenceFrequency)}` : ''}</small></div><CrmDeleteButton collection="tasks" record={task} label="Delete task" disabled={!writer || !!busy} onChanged={query.refresh} /></div>)}</div></section>
        <section className="crm-person-section"><header><h3>Comments</h3><span>{orderedNotes.length}</span></header>{rootNotes.length ? rootNotes.map(note => renderNote(note)) : <p className="crm-person-empty">Your observations make this person more than a contact. Add the first one above.</p>}</section>
        <section className="crm-person-section"><header><h3>Interaction log</h3><button type="button" className="crm-person-text-button" disabled={!writer || !!busy} onClick={() => setInteractionOpen(value => !value)}>{interactionOpen ? 'Close log' : 'Log manually'}</button></header><button type="button" className="crm-person-calendar-action" disabled={!writer || !!busy} onClick={() => setCalendarOpen(true)}><CalendarDots size={19} /><span><strong>Choose from your calendar</strong><small>Add a real event with its original context</small></span><ArrowRight size={15} /></button>
          {interactionOpen && <form className="crm-person-manual-form" onSubmit={event => { event.preventDefault(); const occurred = interactionAt ? new Date(interactionAt).getTime() : Date.now(); void run('interaction', { operation: 'create', collection: 'interactions', record: { title: interactionTitle.trim(), body: interactionBody, bodyFormat: 'markdown', type: interactionType, status: occurred > Date.now() ? 'scheduled' : 'logged', personIds: [current.id], companyIds: [], startAt: occurred, occurredAt: occurred > Date.now() ? null : occurred, attendanceConfirmed: occurred <= Date.now() } }, 'Interaction logged.').then(ok => { if (ok) { setInteractionOpen(false); setInteractionTitle(''); setInteractionBody('') } }) }}><label>What happened?<input autoFocus={logRequested} value={interactionTitle} onChange={event => setInteractionTitle(event.target.value)} required /></label><div><select aria-label="Interaction type" value={interactionType} onChange={event => setInteractionType(event.target.value)}><option value="meeting">Meeting</option><option value="call">Call</option><option value="email">Email</option><option value="message">Message</option><option value="introduction">Introduction</option></select><input aria-label="Interaction time" type="datetime-local" value={interactionAt} onChange={event => setInteractionAt(event.target.value)} /></div><CrmRichText label="Interaction context" value={interactionBody} onChange={setInteractionBody} disabled={!writer || !!busy} /><button type="submit" className="crm-person-primary" disabled={!writer || !!busy || !interactionTitle.trim()}>Save interaction</button></form>}
          <div className="crm-person-timeline">{[...(related?.interactions ?? [])].sort((a, b) => (b.occurredAt ?? b.startAt ?? 0) - (a.occurredAt ?? a.startAt ?? 0)).map(interaction => <article key={interaction.id}><i /><div><header><strong>{interaction.title || interaction.type}</strong><small>{interaction.status}</small><CrmDeleteButton collection="interactions" record={interaction} label="Delete interaction" disabled={!writer || !!busy} onChanged={query.refresh} /></header><p>{date(interaction.occurredAt ?? interaction.startAt)} · {interaction.type}{calendarInteraction(interaction) && (confirmedAttendees(interaction).includes(current.id) ? ' · Attendance confirmed' : ' · Attendance unconfirmed')}</p>
          {calendarInteraction(interaction) && !confirmedAttendees(interaction).includes(current.id) && interaction.status !== 'cancelled' && interaction.startAt !== null && interaction.startAt <= Date.now() && <button type="button" className="crm-person-text-button" disabled={!writer || !!busy} onClick={() => void update('interactions', interaction, { attendanceConfirmed: true, confirmedPersonIds: [...new Set([...confirmedAttendees(interaction), current.id])], status: 'logged', occurredAt: interaction.startAt }, 'confirm-attendance', 'Attendance confirmed.')}>Confirm attendance</button>}{interaction.body && <details><summary>Context</summary><CrmRichTextView value={interaction.bodyFormat === 'markdown' ? interaction.body : plain(interaction.body)} /></details>}{interaction.sourceRefs.map(ref => safeUrl(ref.url ?? '') ? <a key={`${ref.provider}:${ref.externalId}`} href={safeUrl(ref.url!)} target="_blank" rel="noreferrer">{ref.provider}<ArrowSquareOut size={12} /></a> : <small key={`${ref.provider}:${ref.externalId}`}>{ref.provider} · imported</small>)}</div></article>)}</div>{!related?.interactions.length && <p className="crm-person-empty">No individual CRM events logged. Synced email appears in the interaction history above.</p>}</section>
      </>}
      {tab === 'details' && <>
        <section className="crm-person-section"><header><h3>Contact details</h3>{!editing && <button type="button" className="crm-person-text-button" disabled={!writer || !!busy} onClick={beginEdit}>Edit</button>}</header>{editing ? <form className="crm-person-profile-form" onSubmit={event => { event.preventDefault(); try { void update('people', current, { ...profile, emails: normalizeChannels('emails', splitLines(profile.emails)), phones: normalizeChannels('phones', splitLines(profile.phones)), urls: normalizeChannels('urls', splitLines(profile.urls)), tags: splitLines(profile.tags) }, 'profile', 'Contact details saved.').then(ok => { if (ok) setEditing(false) }) } catch (cause) { setError(crmMessage(cause)) } }}><div className="crm-person-photo-controls"><CrmAvatar name={personName(current)} assetId={current.avatarAssetId} size={52} /><div><strong>Contact portrait</strong><small>Your own image · PNG, JPEG, WebP, GIF or AVIF · up to 12 MiB</small><div><button type="button" className="crm-person-small-button" disabled={!writer || !!busy || uploading} onClick={() => portraitInput.current?.click()}>{current.avatarAssetId ? 'Change picture' : 'Upload picture'}</button>{current.avatarAssetId && <button type="button" className="crm-person-text-button" disabled={!writer || !!busy || uploading} onClick={() => void update('people', current, { avatarAssetId: null, portraitOriginal: null, portraitSource: null }, 'portrait-remove', 'Picture removed. Its original remains in saved history.')}>Remove picture</button>}</div></div></div><label>Display name<input ref={displayName} value={profile.fullName} onChange={event => setProfile(value => ({ ...value, fullName: event.target.value }))} /></label><div><label>First name<input value={profile.firstName} onChange={event => setProfile(value => ({ ...value, firstName: event.target.value }))} /></label><label>Last name<input value={profile.lastName} onChange={event => setProfile(value => ({ ...value, lastName: event.target.value }))} /></label></div><label>Role<input value={profile.jobTitle} onChange={event => setProfile(value => ({ ...value, jobTitle: event.target.value }))} /></label><label>Location<input value={profile.location} onChange={event => setProfile(value => ({ ...value, location: event.target.value }))} /></label>{(['emails', 'phones'] as const).map(key => <label key={key}>{key === 'emails' ? 'Email addresses' : 'Phone numbers'}<ContactChannelFields kind={key} value={profile[key].split('\n')} onChange={entries => setProfile(value => ({ ...value, [key]: entries.join('\n') }))} /></label>)}<SocialProfileEditor value={profile.urls.split('\n').filter(Boolean)} onChange={urls => setProfile(value => ({ ...value, urls: urls.join('\n') }))} /><label>Labels<input value={profile.tags} onChange={event => setProfile(value => ({ ...value, tags: event.target.value }))} placeholder="Separate with commas" /></label><label>About<textarea rows={5} value={profile.description} onChange={event => setProfile(value => ({ ...value, description: event.target.value }))} /></label><footer><button type="button" disabled={!writer || !!busy} onClick={() => setEditing(false)}>Cancel</button><button type="submit" className="crm-person-primary" disabled={!writer || !!busy}>Save details</button></footer></form> : <dl className="crm-person-contact-list">{current.emails.map(email => <div key={email}><dt><EnvelopeSimple size={15} />Email</dt><dd><CopyEmailButton address={email} showAddress /></dd></div>)}{current.phones.map(phone => <div key={phone}><dt><Phone size={15} />Phone</dt><dd>{phone}</dd></div>)}{current.urls.length > 0 && <div className="crm-person-social-detail"><dt><LinkSimple size={15} />Profiles</dt><dd><SocialProfileLinks urls={current.urls} />{current.urls.filter(url => !safeUrl(url)).map((url, index) => <small key={index}>{url}</small>)}</dd></div>}{!!current.tags.length && <div><dt>Labels</dt><dd>{current.tags.join(' · ')}</dd></div>}</dl>}</section>

        <section className="crm-person-section"><header><h3>Groups & workflow fields</h3><button type="button" className="crm-person-small-button" disabled={!writer || !!busy} onClick={() => setGroupPickerOpen(true)}>Add to multiple groups</button></header><form className="crm-person-add-group" onSubmit={event => { event.preventDefault(); void run('group', { operation: 'membership', groupId: addGroup, entity }, 'Added to group.').then(ok => { if (ok) setAddGroup('') }) }}><select aria-label="Add contact to group" value={addGroup} onChange={event => setAddGroup(event.target.value)}><option value="">Add to a group…</option>{groups.filter(group => !linkedGroups.has(group.id) && (group.entityType === 'person' || Array.isArray(group.entityTypes) && group.entityTypes.includes('person'))).map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select><button type="submit" className="crm-person-small-button" disabled={!writer || !!busy || !addGroup}>Add</button></form>{related?.groups.map(group => <section className="crm-person-group" key={group.id}><header><strong>{group.name}</strong><button type="button" aria-label={`Remove from group ${group.name}`} className="crm-person-text-button" disabled={!writer || !!busy} onClick={() => { const membership = related.memberships.find(member => member.groupId === group.id); if (membership) void run(`group:${group.id}`, { operation: 'membership', groupId: group.id, entity, remove: true, expectedRecordRevision: membership.revision }, 'Removed from group. Original field values are retained.') }}>Remove from group</button></header>{related.fields.filter(field => field.groupId === group.id && field.entityType === 'person').map(field => { const saved = related.fieldValues.find(value => value.fieldId === field.id && value.entityId === current.id); return <FieldEditor key={`${field.id}:${saved?.revision ?? 0}`} field={field} saved={saved} members={members} disabled={!writer || !!busy} onSave={value => run(`field:${field.id}`, { operation: 'set_field', fieldId: field.id, entity, expectedRecordRevision: saved?.revision ?? 0, value }, `${field.name} saved in ${group.name}.`)} /> })}</section>)}</section>
        {!!current.profileCaptureIds?.length && <section className="crm-person-section crm-person-capture-sources"><header><h3>Captured profiles</h3><span>{new Set(current.profileCaptureIds).size}</span></header><p className="crm-person-help">Open a retained capture to read or download the original page and its collected details.</p>{[...new Set(current.profileCaptureIds)].map((id, index) => <a key={id} href={`#/people?capture=${encodeURIComponent(id)}`}>View retained profile capture {index + 1}<ArrowSquareOut size={12} /></a>)}</section>}
        {!editing && <ProfileMediaPanel person={current} onUploadPhoto={() => portraitInput.current?.click()} disabled={!writer || !!busy || uploading} onChanged={() => { onChanged(); query.refresh() }} />}
        <section className="crm-person-section"><header><h3>Enrich with your assistant</h3><NotePencil size={16} /></header><p className="crm-person-help">Download a brief for this person, ask ChatGPT to research it, and upload the returned proposals in Review. You approve every change.</p><button type="button" className="crm-person-small-button" onClick={enrichmentBrief}>Download enrichment brief <ArrowSquareOut size={13} /></button></section><details className="crm-person-source"><summary>Original sources & provenance</summary>{current.sourceRefs.map(ref => <div key={`${ref.provider}:${ref.accountId}:${ref.externalId}`}><strong>{ref.provider}</strong><small>Source ID: {ref.externalId}</small><small>Observed: {date(ref.observedAt ?? null)}</small></div>)}<p>Original provider data is retained locally. Edits preserve the source identity.</p></details>
        <button type="button" className="crm-person-text-button crm-person-archive" disabled={!writer || !!busy} onClick={() => void run('archive', { operation: 'archive', collection: 'people', id: current.id, expectedRecordRevision: current.revision }, 'Contact archived.').then(ok => { if (ok) closeArchivedContact() })}>Archive contact</button>
      </>}
      {tab === 'mentions' && <CrmMentionPassages kind="person" id={person.id} />}
      {tab === 'connections' && <>
        <section className="crm-person-section"><header><h3>Make a meaningful connection</h3><LinkSimple size={17} /></header><p className="crm-person-help">Add what you know, with context. Sharing an event never creates a friendship automatically.</p><form className="crm-person-relation-form" onSubmit={event => { event.preventDefault(); void relationSubmit() }}>{!editingRelation && <><label>Find a person<input value={search} onChange={event => { setSearch(event.target.value); setTargetId('') }} placeholder="Search names, emails, or companies…" /></label>{searchBusy && <small>Finding people…</small>}{!!searchRows.length && <div className="crm-person-search-results">{searchRows.map(row => <div key={row.id}><button type="button" className={targetId === row.id ? 'is-selected' : ''} onClick={() => { setTargetId(row.id); setTargets(value => new Map(value).set(row.id, row)) }}><UserCircle size={20} /><span><strong>{personName(row)}</strong><small>{row.jobTitle || row.emails[0]}</small></span>{targetId === row.id && <Check size={15} />}</button><button type="button" title="Compare for merging" className="crm-person-text-button" disabled={!writer || !!busy} onClick={() => { setMergePerson(row); setMergeConsent(false) }}>Compare</button></div>)}</div>}</>}<label>Relationship<input value={relation} onChange={event => setRelation(event.target.value)} placeholder="Introduced by, works with, friend…" required /></label><label>Context<textarea value={context} onChange={event => setContext(event.target.value)} placeholder="How are they connected? When did you learn this?" rows={3} /></label><footer>{editingRelation && <button type="button" onClick={() => { setEditingRelation(null); setRelation('knows'); setContext('') }}>Cancel edit</button>}<button type="submit" className="crm-person-primary" disabled={!writer || !!busy || !relation.trim() || !editingRelation && !targetId}>{editingRelation ? 'Save connection' : 'Add connection'}</button></footer></form></section>
        <section className="crm-person-section"><header><h3>Connected to</h3><span>{related?.relationships.length ?? 0}</span></header>{related?.relationships.filter(edge => !edge.archivedAt).map(edge => { const outgoing = edge.from.id === current.id, target = outgoing ? edge.to : edge.from; return <article className="crm-person-edge" key={edge.id}><div><span>{outgoing ? edge.relation : `← ${edge.relation}`}</span><button type="button" disabled={target.type !== 'person' || !onSelectPerson} onClick={() => onSelectPerson?.(target.id)}>{targetLabel(target)}</button>{edge.context && <p>{edge.context}</p>}<small>{edge.confirmed ? 'Confirmed connection' : 'Unconfirmed suggestion'}{edge.sourceRefs[0] ? ` · ${edge.sourceRefs[0].provider}` : ' · Added by you'}</small>{!!edge.evidence.length && <details><summary>Evidence</summary>{edge.evidence.map((evidence, index) => <p key={index}>{evidence.label}{evidence.excerpt ? ` · ${evidence.excerpt}` : ''}{safeUrl(evidence.url ?? '') && <a href={safeUrl(evidence.url!)} target="_blank" rel="noreferrer">Open source</a>}</p>)}</details>}</div><div><button type="button" className="crm-person-icon" aria-label={`Edit connection to ${targetLabel(target)}`} disabled={!writer || !!busy} onClick={() => { setEditingRelation(edge); setRelation(edge.relation); setContext(edge.context) }}><PencilSimple size={14} /></button><button type="button" className="crm-person-icon" aria-label={`Remove connection to ${targetLabel(target)}`} disabled={!writer || !!busy} onClick={() => void run(`edge:${edge.id}`, { operation: 'archive', collection: 'relationships', id: edge.id, expectedRecordRevision: edge.revision }, 'Connection archived.')}><X size={14} /></button></div></article> })}{!related?.relationships.length && <p className="crm-person-empty">Build a map from the connections you actually know.</p>}</section>
        {mergePerson && <section className="crm-person-merge"><header><h3>Compare before merging</h3><button type="button" className="crm-person-icon" aria-label="Close merge comparison" onClick={() => setMergePerson(null)}><X size={16} /></button></header><div>{[current, mergePerson].map((record, index) => <article key={record.id}><small>{index ? 'Merge into this contact' : 'Keep this contact'}</small><strong>{personName(record)}</strong><p>{record.emails.join('\n') || 'No email'}</p><p>{record.phones.join('\n') || 'No phone'}</p><p>{record.jobTitle || 'No role'}</p></article>)}</div><p>Contact channels, comments, group memberships and connections are retained. Conflicting originals stay in merge history. The current contact remains the primary record.</p><label><input type="checkbox" checked={mergeConsent} onChange={event => setMergeConsent(event.target.checked)} />I checked these are the same person.</label><button type="button" className="crm-person-primary" disabled={!writer || !!busy || !mergeConsent} onClick={() => void run('merge', { operation: 'merge', survivorId: current.id, duplicateIds: [mergePerson.id], expectedRevisions: { [current.id]: current.revision, [mergePerson.id]: mergePerson.revision } }, 'Contacts merged. You can undo this from History.').then(ok => { if (ok) { setMergePerson(null); setSearch('') } })}>Merge these contacts</button></section>}
      </>}
      {tab === 'history' && <section className="crm-person-section"><header><h3>Every edit leaves a trace</h3><ClockCounterClockwise size={17} /></header><p className="crm-person-help">Review saved versions and reverse a merge. Newer edits are protected from an outdated restore.</p>{related?.history.map(entry => <article className="crm-person-history" key={entry.id}><header><strong>{entry.operation.replaceAll('_', ' ')}</strong><small>{date(entry.createdAt)}</small></header><p>{entry.actor}</p><details><summary>Compare saved versions</summary><div><section><strong>Before</strong><pre>{JSON.stringify(entry.before && { fullName: entry.before.fullName, emails: entry.before.emails, phones: entry.before.phones, jobTitle: entry.before.jobTitle, description: entry.before.description, location: entry.before.location, affiliations: entry.before.affiliations }, null, 2)}</pre></section><section><strong>After</strong><pre>{JSON.stringify(entry.after && { fullName: entry.after.fullName, emails: entry.after.emails, phones: entry.after.phones, jobTitle: entry.after.jobTitle, description: entry.after.description, location: entry.after.location, affiliations: entry.after.affiliations }, null, 2)}</pre></section></div></details>{entry.operation === 'merge' ? <button type="button" className="crm-person-small-button" disabled={!writer || !!busy} onClick={() => void run(`undo:${entry.id}`, { operation: 'undo_merge', historyId: entry.id }, 'Merge undone.')}>Undo merge</button> : entry.before && <button type="button" className="crm-person-small-button" disabled={!writer || !!busy} onClick={() => void run(`restore:${entry.id}`, { operation: 'restore_version', historyId: entry.id, expectedRecordRevision: current.revision }, 'Earlier version restored.')}>Restore earlier version</button>}</article>)}{!related?.history.length && <p className="crm-person-empty">Your edits will appear here. Imported source records are preserved separately.</p>}</section>}
      </fieldset>
    </div>
    {calendarOpen && <div className="crm-person-calendar-overlay"><CalendarPicker personId={current.id} personEmails={current.emails} disabled={!writer || !!busy} onClose={() => setCalendarOpen(false)} onSelect={logCalendar} /></div>}
  </dialog>
}
