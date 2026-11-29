import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowsOut, ArrowsIn, ArrowSquareOut, MagnifyingGlass, Minus, Plus, UsersThree, X } from '@phosphor-icons/react'
import { crmAll, crmCommand, crmMessage, personName, useCrmQuery, type CrmStatus } from './client.ts'
import { CrmAvatar, CrmDialog, CrmEmpty } from './CrmControls.tsx'
import { useRepoStatus } from '../data/repo.ts'
import { buildPeopleMap, fitPeopleMap } from './peopleMap.ts'
import { organizationClusters } from './organizationClusters.ts'
import type { CrmCompany, CrmGroup, CrmInteraction, CrmMembership, CrmPerson, CrmRelationship } from './types.ts'
import './peopleNetwork.css'

const EMPTY = { companies: [] as CrmCompany[], people: [] as CrmPerson[], groups: [] as CrmGroup[], memberships: [] as CrmMembership[], relationships: [] as CrmRelationship[] }
const displayName = (p: CrmPerson) => personName(p)
const searchText = (p: CrmPerson) => [displayName(p), p.jobTitle, ...p.emails, ...p.tags, ...(p.affiliations ?? []).flatMap(a => [a.organization, a.role, a.degree, a.field])].filter(Boolean).join(' ').toLocaleLowerCase()

export default function PeopleNetwork({ onSelectPerson, groupId, initialQuery = '' }: { onSelectPerson: (person: CrmPerson) => void; groupId?: string; initialQuery?: string }) {
  const writer = useRepoStatus(state => state.writer)
  const { data: status } = useCrmQuery<CrmStatus | null>('status', null)
  const [data, setData] = useState(EMPTY), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [organization,setOrganization] = useState('')
  const [query, setQuery] = useState(initialQuery), [focusId, setFocus] = useState(''), [bucket, setBucket] = useState('')
  const [context, setContext] = useState(false), [events, setEvents] = useState<CrmInteraction[]>([]), [eventError, setEventError] = useState('')
  const [connection, setConnection] = useState(false), [target, setTarget] = useState(''), [targetQuery, setTargetQuery] = useState(''), [relation, setRelation] = useState('knows'), [note, setNote] = useState(''), [busy, setBusy] = useState(false)
  const [viewport, setViewport] = useState({ width: 900, height: 560 }), [view, setView] = useState({ scale: 1, x: 0, y: 0 }), [expanded, setExpanded] = useState(false)
  const scene = useRef<HTMLDivElement>(null), drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    void Promise.all([crmAll('people', controller.signal), crmAll('groups', controller.signal), crmAll('memberships', controller.signal), crmAll('relationships', controller.signal),crmAll('companies',controller.signal)]).then(([people, groups, memberships, relationships, companies]) => {
      if (!controller.signal.aborted) { setData({ people, groups, memberships, relationships, companies }); setError(''); setLoading(false) }
    }).catch(cause => { if (!controller.signal.aborted) { setError(crmMessage(cause)); setLoading(false) } })
    return () => controller.abort()
  }, [status?.revision])
  useEffect(() => {
    if (!context) return
    const controller = new AbortController()
    setEventError(''); setEvents([])
    void crmAll('interactions', controller.signal).then(rows => { if (!controller.signal.aborted) setEvents(rows) })
      .catch(cause => { if (!controller.signal.aborted) setEventError(crmMessage(cause)) })
    return () => controller.abort()
  }, [context, status?.revision])
  const graph = useMemo(() => {
    const members = new Map<string, Set<string>>()
    for (const m of data.memberships) if (m.entityType === 'person') {
      if (!members.has(m.entityId)) members.set(m.entityId, new Set())
      members.get(m.entityId)!.add(m.groupId)
    }
    const groups = new Map(data.groups.map(g => [g.id,g.name]))
    const people = data.people.filter(p => !p.mergedIntoId && (!groupId || members.get(p.id)?.has(groupId))).sort((a,b) => displayName(a).localeCompare(displayName(b)) || a.id.localeCompare(b.id))
    const personById = new Map(people.map(p => [p.id,p]))
    const links = data.relationships.filter(e => e.confirmed && e.from.type === 'person' && e.to.type === 'person' && personById.has(e.from.id) && personById.has(e.to.id))
    const buckets = new Map<string,{name:string; count:number}>()
    const counts = new Map<string,number>(), text = new Map<string,string>()
    const orgs=organizationClusters(people,data.companies)
    for (const p of people) {
      text.set(p.id,[searchText(p),p.location,p.description,...Array.from(orgs.byPerson.get(p.id) ?? [],id=>orgs.names.get(id))].join(' ').toLowerCase())
      const ids = members.get(p.id)
      for (const id of ids?.size ? ids : ['ungrouped']) counts.set(id,(counts.get(id) ?? 0) + 1)
    }
    for (const [id,count] of counts) buckets.set(id,{name:groups.get(id) || 'Ungrouped people',count})
    return { people, personById, members, links, buckets, text, orgs }
  }, [data,groupId])
  const focused = graph.personById.get(focusId), term = query.toLocaleLowerCase().trim(), activeBucket = groupId || bucket
  const pool = useMemo(() => graph.people.filter(person =>
    (!organization || graph.orgs.byOrg.get(organization)?.has(person.id)) &&
    (!activeBucket || (activeBucket === 'ungrouped' ? !graph.members.get(person.id)?.size : graph.members.get(person.id)?.has(activeBucket)))
  ), [graph, organization, activeBucket])
  const map = useMemo(() => buildPeopleMap(pool, data.companies, graph.links, context ? events : []), [pool, data.companies, graph.links, context, events])
  const matches = useMemo(() => term ? pool.filter(person => graph.text.get(person.id)?.includes(term)) : [], [pool, graph.text, term])
  const matchingIds = useMemo(() => new Set(matches.map(person => person.id)), [matches])
  const related = useMemo(() => {
    const ids = new Set<string>(focusId ? [focusId] : [])
    for (const id of map.neighbors.get(focusId) || []) {
      ids.add(id)
      if (map.byId.get(id)?.kind !== 'person') for (const person of map.neighbors.get(id) || []) ids.add(person)
    }
    return ids
  }, [map, focusId])
  const sceneVisible = !loading && pool.length > 0
  useEffect(() => {
    const element = scene.current
    if (!element) return
    const measure = () => { if (element.clientWidth && element.clientHeight) setViewport({ width: element.clientWidth, height: element.clientHeight }) }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure); observer.observe(element)
    return () => observer.disconnect()
  }, [sceneVisible])
  useEffect(() => {
    const fit = fitPeopleMap(map.bounds, viewport.width, viewport.height)
    // Start smaller groups at reading size; the same canvas continues below and Fit shows the overview.
    setView(pool.length <= 200 && fit.scale < .65 ? { scale: .65, x: (viewport.width - map.bounds.width * .65) / 2, y: 36 } : fit)
  }, [map, viewport, pool.length])
  useEffect(() => {
    const element = scene.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      if (!element.contains(document.activeElement)) return
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) {
        const rect = element.getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top
        setView(old => { const scale = Math.max(.06, Math.min(3, old.scale * Math.exp(-event.deltaY * .006))), factor = scale / old.scale; return { scale, x: x - (x - old.x) * factor, y: y - (y - old.y) * factor } })
      } else setView(old => ({ ...old, x: old.x - event.deltaX, y: old.y - event.deltaY }))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [sceneVisible])
  useEffect(() => { if (!expanded) return; const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false) }; window.addEventListener('keydown', escape); return () => window.removeEventListener('keydown', escape) }, [expanded])
  function resetView() { setView(fitPeopleMap(map.bounds, viewport.width, viewport.height)) }
  function zoom(factor: number) { setView(old => { const scale = Math.max(.06, Math.min(3, old.scale * factor)), ratio = scale / old.scale; return { scale, x: viewport.width / 2 - (viewport.width / 2 - old.x) * ratio, y: viewport.height / 2 - (viewport.height / 2 - old.y) * ratio } }) }
  const choosePerson = useCallback((id: string) => {
    const node = map.byId.get(id)
    if (!node) return
    setFocus(id); setQuery('')
    setView(old => { const scale = Math.max(.9, old.scale); return { scale, x: viewport.width / 2 - node.x * scale, y: viewport.height / 2 - node.y * scale } })
  }, [map, viewport])
  const moveFocus = useCallback((id: string, key: string) => {
    const origin = map.byId.get(id)!
    const candidates = map.nodes.filter(node => node.kind === 'person' && node.id !== id && (key === 'ArrowRight' ? node.x > origin.x : key === 'ArrowLeft' ? node.x < origin.x : key === 'ArrowDown' ? node.y > origin.y : node.y < origin.y))
    candidates.sort((a, b) => Math.hypot(a.x - origin.x, a.y - origin.y) - Math.hypot(b.x - origin.x, b.y - origin.y))
    if (!candidates[0]) return
    const next = candidates[0].id; choosePerson(next)
    requestAnimationFrame(() => scene.current?.querySelector<SVGGElement>(`[data-person-id="${CSS.escape(next)}"]`)?.focus())
  }, [map, choosePerson])
  async function addConnection() {
    if (!writer || busy || !focused || !target || target === focused.id) return
    setBusy(true); setError('')
    try {
      await crmCommand({ operation: 'create', collection: 'relationships', record: { from: { type: 'person', id: focused.id }, to: { type: 'person', id: target }, relation: relation.trim() || 'knows', confirmed: true, context: note, evidence: [{ label: 'Added by you' }] } })
      setConnection(false)
    } catch (cause) { setError(crmMessage(cause)) } finally { setBusy(false) }
  }
  const detailed = view.scale >= .38
  const labelScale = Math.max(.38, Math.min(1, Math.round(view.scale * 20) / 20))
  const labelSize = Math.max(12, 10 / labelScale), hubHeight = Math.max(36, 28 / labelScale)
  const drawing = useMemo(() => <>
    <g className="crm-map-edges">{map.edges.map(edge => {
      const a = map.byId.get(edge.from)!, b = map.byId.get(edge.to)!
      const muted = focused && (!related.has(edge.from) || !related.has(edge.to))
      return <line key={edge.id} className={`is-${edge.kind}${muted ? ' is-muted' : ''}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} vectorEffect="non-scaling-stroke"><title>{edge.label}</title></line>
    })}</g>
    {map.nodes.filter(node => node.kind !== 'person').map(node => <g key={node.id} data-map-node="true" transform={`translate(${node.x} ${node.y})`} className={`crm-map-hub is-${node.kind}${focused && !related.has(node.id) ? ' is-muted' : ''}`} role="button" tabIndex={-1} aria-label={node.label + (node.kind === 'organization' ? ': shared organization' : ': shared event')} onClick={() => { if (node.kind === 'organization') { setOrganization(node.recordId); setFocus(''); setQuery('') } }}>
      <rect x={-76} y={-hubHeight / 2} width={152} height={hubHeight} rx={6} />
      <foreignObject x={-70} y={-hubHeight / 2 + 3} width={140} height={hubHeight - 6} pointerEvents="none"><span className="crm-map-hub-label" style={{ fontSize: Math.max(11, 10 / labelScale), lineHeight: 1.2 }}>{node.label}</span></foreignObject><title>{node.label}</title>
    </g>)}
    {pool.map((person, index) => {
      const point = map.byId.get(person.id)!, name = displayName(person), selected = person.id === focusId
      const muted = focused ? !related.has(person.id) : !!term && !matchingIds.has(person.id)
      return <g data-map-node="true" data-person-id={person.id} data-search-match={term && matchingIds.has(person.id) || undefined} className={`crm-graph-person${selected ? ' is-selected' : ''}${muted ? ' is-muted' : ''}`} key={person.id} transform={`translate(${point.x} ${point.y})`} role="button" tabIndex={selected || !focusId && index === 0 ? 0 : -1} aria-label={name} onClick={() => choosePerson(person.id)} onDoubleClick={() => onSelectPerson(person)} onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choosePerson(person.id) }
        else if (event.key.startsWith('Arrow')) { event.preventDefault(); event.stopPropagation(); moveFocus(person.id, event.key) }
      }}>
        <circle r={23} className="crm-person-outline" />
        {detailed && <foreignObject x={-19} y={-19} width={38} height={38} pointerEvents="none"><CrmAvatar name={name} assetId={person.avatarAssetId} size={38} /></foreignObject>}
        {(detailed || selected || matchingIds.has(person.id)) && <foreignObject x={-78} y={27} width={156} height={Math.max(34, labelSize * 2.4)} pointerEvents="none" aria-hidden="true"><span className="crm-network-label" style={{ fontSize: labelSize, lineHeight: 1.2 }}>{name}</span></foreignObject>}
        <title>{name}{person.jobTitle ? ' · ' + person.jobTitle : ''}</title>
      </g>
    })}
  </>, [map, pool, focused, related, detailed, term, matchingIds, focusId, onSelectPerson, choosePerson, moveFocus, labelScale, labelSize, hubHeight])
  return <section className="crm-network crm-network-browser">
    <header className="crm-network-toolbar"><div><UsersThree size={19} /><strong>People map</strong><span>{pool.length.toLocaleString()} people · {map.edges.filter(edge => edge.kind === 'relationship').length.toLocaleString()} confirmed connections · {map.isolated.toLocaleString()} unconnected</span></div>
      <label className="crm-search"><MagnifyingGlass size={16} /><input aria-label="Find someone on the map" value={query} placeholder="Find a person, role or organization" onChange={e => { setQuery(e.target.value); setFocus('') }} onKeyDown={e => { if (e.key === 'Enter' && matches[0]) { e.preventDefault(); choosePerson(matches[0].id) } }} /></label>
    </header>
    <div className="crm-network-filters">
      {!groupId && <label>Group<select aria-label="Explore a network group" value={bucket} onChange={e => { setBucket(e.target.value); setFocus(''); setQuery('') }}><option value="">All groups</option>{[...graph.buckets].sort((a, b) => b[1].count - a[1].count || a[1].name.localeCompare(b[1].name)).map(([id, group]) => <option key={id} value={id}>{group.name} ({group.count})</option>)}</select></label>}
      <label>Organization<select aria-label="Explore a shared organization" value={organization} onChange={e => { setOrganization(e.target.value); setFocus(''); setQuery('') }}><option value="">All employers and schools</option>{[...graph.orgs.byOrg].filter(([, ids]) => ids.size > 1).sort((a, b) => graph.orgs.names.get(a[0])!.localeCompare(graph.orgs.names.get(b[0])!)).map(([id, ids]) => <option key={id} value={id}>{graph.orgs.names.get(id)} ({ids.size})</option>)}</select></label>
      <label className="crm-context-toggle"><input type="checkbox" checked={context} onChange={e => setContext(e.target.checked)} />Shared events</label>
      {(bucket || organization) && <button className="crm-link-button" type="button" onClick={() => { setBucket(''); setOrganization(''); setFocus(''); setQuery('') }}>Clear filters</button>}
    </div>
    {error && <p role="alert" className="crm-error">{error}</p>}
    {term && <div className="crm-map-search-results" aria-label="Map search results"><span>{matches.length} matches</span>{matches.slice(0, 6).map(person => <button type="button" key={person.id} onClick={() => choosePerson(person.id)}><CrmAvatar name={displayName(person)} assetId={person.avatarAssetId} size={24} />{displayName(person)}</button>)}<button type="button" className="crm-icon" aria-label="Clear map search" onClick={() => setQuery('')}><X size={14} /></button></div>}
    {loading ? <p role="status">Loading your network…</p> : !pool.length ? <CrmEmpty title="No people in this view">Choose another group or clear the organization filter.</CrmEmpty> : <>
      <div className={`crm-network-canvas${expanded ? ' is-expanded' : ''}`} ref={scene}>
        <svg viewBox={`0 0 ${viewport.width} ${viewport.height}`} role="group" tabIndex={0} aria-label="People relationship map" aria-description="Drag to pan, or focus the map and scroll. Pinch or use the zoom buttons. Select a person to highlight connections; double-click to open their record." onPointerDown={e => {
          if (e.button !== 0 || (e.target as Element).closest('[data-map-node]')) return
          drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }; e.currentTarget.setPointerCapture(e.pointerId)
        }} onPointerMove={e => { const d = drag.current; if (d) setView(old => ({ ...old, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y })) }} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }} onLostPointerCapture={() => { drag.current = null }} onKeyDown={e => {
          if (e.key === 'Escape') { setFocus(''); setExpanded(false) }
          if (e.target !== e.currentTarget) return
          if (['+', '='].includes(e.key)) { e.preventDefault(); zoom(1.25) }
          else if (e.key === '-') { e.preventDefault(); zoom(.8) }
          else if (e.key === '0') { e.preventDefault(); resetView() }
          else if (e.key.startsWith('Arrow')) { e.preventDefault(); setView(old => ({ ...old, x: old.x + (e.key === 'ArrowLeft' ? 80 : e.key === 'ArrowRight' ? -80 : 0), y: old.y + (e.key === 'ArrowUp' ? 80 : e.key === 'ArrowDown' ? -80 : 0) })) }
        }}><rect width={viewport.width} height={viewport.height} fill="transparent" /><g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>{drawing}</g></svg>
        {focused && <div className="crm-network-focus"><CrmAvatar name={displayName(focused)} assetId={focused.avatarAssetId} size={34} /><div><strong>{displayName(focused)}</strong><span>{[...related].filter(id => map.byId.get(id)?.kind === 'person').length - 1} related people</span></div><button className="crm-icon" aria-label="Open selected contact" onClick={() => onSelectPerson(focused)}><ArrowSquareOut size={17} /></button><button className="crm-button" disabled={!writer || busy} onClick={() => { setConnection(true); setTarget(''); setTargetQuery(''); setNote(''); setRelation('knows') }}><Plus size={14} />Connect</button><button className="crm-icon" aria-label="Clear selected person" onClick={() => setFocus('')}><X size={15} /></button></div>}
        <button className="crm-icon crm-map-expand" type="button" aria-label={expanded ? 'Collapse people map' : 'Expand people map'} onClick={() => setExpanded(old => !old)}>{expanded ? <ArrowsIn size={17} /> : <ArrowsOut size={17} />}</button>
        <div className="crm-network-controls"><span className="crm-map-legend"><i />Connection<i className="is-affiliation" />Shared organization{context && <><i className="is-event" />Event</>}</span><div><button className="crm-icon" aria-label="Zoom out" disabled={view.scale <= .06} onClick={() => zoom(.8)}><Minus size={16} /></button><span>{Math.round(view.scale * 100)}%</span><button className="crm-icon" aria-label="Zoom in" disabled={view.scale >= 3} onClick={() => zoom(1.25)}><Plus size={16} /></button><button className="crm-button" aria-label="Fit network" onClick={resetView}>Fit map</button></div></div>
      </div><p className="crm-map-help">Drag or scroll to explore · Pinch to zoom · Select a person to highlight their connections</p>
    </>}
    {eventError && <p className="crm-error" role="alert">{eventError}</p>}
    {connection && focused && <CrmDialog title={'Connect ' + displayName(focused)} onClose={() => setConnection(false)}><form className="crm-form" onSubmit={e => { e.preventDefault(); void addConnection() }}>
      <label>Find a contact<input type="search" value={targetQuery} onChange={e => { setTargetQuery(e.target.value); setTarget('') }} /></label>
      <label>Person<select required value={target} onChange={e => setTarget(e.target.value)}><option value="">Choose someone</option>{graph.people.filter(person => person.id !== focused.id && graph.text.get(person.id)!.includes(targetQuery.trim().toLocaleLowerCase())).slice(0, 100).map(person => <option key={person.id} value={person.id}>{displayName(person)}{person.jobTitle ? ' · ' + person.jobTitle : ''}</option>)}</select></label>
      <label>Relationship<input value={relation} onChange={e => setRelation(e.target.value)} /></label><label>Context<textarea value={note} onChange={e => setNote(e.target.value)} /></label>
      {error && <p className="crm-error" role="alert">{error}</p>}<button className="crm-button is-primary" disabled={!writer || busy || !target}>{busy ? 'Saving…' : 'Add connection'}</button></form></CrmDialog>}
  </section>
}
