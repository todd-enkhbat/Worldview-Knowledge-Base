import { Sparkle, ArrowUpRight, CaretDown } from '@phosphor-icons/react'
import './websiteEnrichment.css'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { crmMessage, crmGet, crmPost, notifyCrmChanged } from './client.ts'
import { profileCapturePost } from './ProfileCaptureClient.ts'
import type { CompanyEnrichmentMatch } from './companyMatchTypes.ts'
import type { CrmCompany, CrmPerson } from './types.ts'

interface Suggestion { name: string; description: string; url: string; sourceUrl: string }
interface Receipt { status: 'saved' | 'review'; message?: string; draftId: string; sourceNotice?: string; record?: CrmCompany | CrmPerson }
export function WebsiteEnrichment({ type, name, initialUrl = '', targetId, groupId, disabled, onSaved, onCollectProfile, toolbarStart }: { toolbarStart?: ReactNode; onCollectProfile?: () => void; type: 'person' | 'company'; name: string; initialUrl?: string; targetId?: string; groupId?: string; disabled: boolean; onSaved?: (record: CrmCompany | CrmPerson) => void }) {
  const [url, setUrl] = useState(initialUrl), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [draft, setDraft] = useState('')
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [sources, setSources] = useState<{provider: string; status: string; url?: string}[]>([])
  const [failed, setFailed] = useState(false)
  const [matches, setMatches] = useState<CompanyEnrichmentMatch[]>([])
  const [matchQuery, setMatchQuery] = useState(name), [matching, setMatching] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(!targetId)
  const [chosen, setChosen] = useState<Suggestion | null>(null)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const last = useRef({ key: '', id: '' })
  async function enrichSaved(selectionToken?: string, search?: string) {
    setBusy(true); setFailed(false); setMessage(''); setDraft('')
    try {
      const result = await crmPost<{ fields: string[]; sources: typeof sources; status: string; message?: string; matches?: CompanyEnrichmentMatch[]; record?: CrmCompany | CrmPerson }>(`${type === 'person' ? 'people' : 'companies'}/${encodeURIComponent(targetId!)}/enrich`, { requestId: crypto.randomUUID(), ...(selectionToken ? { selectionToken } : {}), ...(search !== undefined ? { matchQuery: search } : {}) })
      if (!mounted.current) return
      setMatches(result.matches || []); setMatching(result.status === 'needs-match')
      setMessage(result.message || (result.fields.length ? `${result.fields.length} fields updated` : 'No new verified details in the available sources.'))
      setSources(result.sources)
      if (result.status === 'needs-match' && !result.matches?.length) setSourcesOpen(true)
      if (result.fields.length) { notifyCrmChanged(); if (result.record) onSaved?.(result.record) }
    } catch (error) { if (mounted.current) { setFailed(true); setMessage(crmMessage(error)) } } finally { if (mounted.current) setBusy(false) }
  }
  async function discover() {
    if (type === 'company' && targetId) { await enrichSaved(undefined, matchQuery || name); return }
    setBusy(true); setFailed(false); setMessage(''); setDraft(''); setSuggestions([]); setChosen(null)
    try {
      const result = type === 'company' ? await crmGet<{ suggestions: { name: string; website: string; source: string }[] }>('company-suggestions?q=' + encodeURIComponent(name) + '&online=true').then(result => ({ suggestions: result.suggestions.filter(row => row.website).map(row => ({ name: row.name, url: row.website, description: row.source === 'CRM' ? 'Saved CRM website' : 'Suggested website · verify the company before saving', sourceUrl: row.website })) })) : await profileCapturePost<{ suggestions: Suggestion[] }>('discover', { entityType: type, name })
      if (!mounted.current) return
      setSuggestions(result.suggestions)
      if (!result.suggestions.length) setMessage('No official website found. You can paste a known profile URL.')
    } catch (error) { setFailed(true); setMessage(crmMessage(error)) } finally { setBusy(false) }
  }
  async function enrich() {
    setBusy(true); setFailed(false); setMessage(''); setDraft('')
    const website = /^https?:\/\//i.test(url.trim()) ? url.trim() : 'https://' + url.trim()
    const key = JSON.stringify([website, targetId, groupId, type, name, chosen?.sourceUrl])
    if (last.current.key !== key) last.current = { key, id: crypto.randomUUID() }
    try {
      const result = await profileCapturePost<Receipt>('enrich-url', { requestId: last.current.id, url: website, type, targetId, groupId, name, wikidataSourceUrl: chosen?.url === website && chosen.sourceUrl.startsWith('https://www.wikidata.org/wiki/') ? chosen.sourceUrl : undefined })
      if (!mounted.current) return
      if (result.status === 'saved' && result.record) {
        setMatches([]); setMatching(false)
        setMessage(result.sourceNotice || 'Profile saved.'); onSaved?.(result.record)
      } else { setDraft(result.draftId); setMessage(result.message || 'Review the captured profile.') }
      last.current.key = ''
    } catch (error) { setFailed(true); setMessage(crmMessage(error)) } finally { setBusy(false) }
  }
  return <section className={`crm-website-enrichment${targetId ? ' has-saved-profile' : ''}${toolbarStart ? ' has-leading-action' : ''}`} aria-label="Profile enrichment">
    {toolbarStart && <div className="crm-enrichment-leading">{toolbarStart}</div>}
    {targetId && <div className="crm-enrichment-actions"><button type="button" className="crm-button" disabled={busy || disabled} onClick={() => void enrichSaved()}><Sparkle size={15} />{busy ? 'Checking…' : 'Enrich'}</button></div>}
    {message && <p className={`crm-enrichment-result${failed ? ' is-error' : ''}`} role={failed ? 'alert' : 'status'}>{message}{draft && <> · <a href={'#/people?capture=' + encodeURIComponent(draft)}>Review capture</a></>}</p>}
    {matching && <div className="crm-company-match-picker" aria-label="Choose company match">
      <div className="crm-company-match-search"><input aria-label="Search company matches" name="company-match" autoComplete="off" value={matchQuery} disabled={busy || disabled} onChange={event => setMatchQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !busy && !disabled && matchQuery.trim().length >= 2) { event.preventDefault(); void enrichSaved(undefined, matchQuery) } }} /><button type="button" className="crm-button" disabled={busy || disabled || matchQuery.trim().length < 2} onClick={() => void enrichSaved(undefined, matchQuery)}>Search</button></div>
      {matches.map(match => <article key={match.token} className="crm-company-match"><span className="crm-company-match-mark" aria-hidden="true">{match.name.slice(0, 1)}{match.logoUrl && <img src={match.logoUrl} alt="" width={32} height={32} loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.style.display = 'none' }} />}</span><div><strong>{match.name}</strong><a href={match.website} target="_blank" rel="noreferrer">{match.domain}<ArrowUpRight size={11} /></a>{match.description && <p>{match.description}</p>}<small>{match.reason}</small><a className="crm-company-match-source" href={match.sourceUrl} target="_blank" rel="noreferrer">Source: {match.source}</a><button type="button" className="crm-button" disabled={busy || disabled} aria-label={`Enrich with ${match.name}`} onClick={() => void enrichSaved(match.token)}>Use this company</button></div></article>)}
      <p className="crm-company-match-help">Choose the business you mean to fill missing details. Your existing notes and details stay saved.</p>
      <button type="button" className="crm-link-button" onClick={() => setSourcesOpen(true)}>Enter a website instead</button>
    </div>}
    <details className="crm-enrichment-sources" open={sourcesOpen} onToggle={event => setSourcesOpen(event.currentTarget.open)}>
      <summary>Sources<CaretDown size={12} /></summary>
      <div className="crm-enrichment-source-body">
        {!!sources.length && <ul className="crm-enrichment-receipt">{sources.map(source => <li key={source.provider}><span>{source.provider}</span><small>{source.status}</small>{source.url && /^https?:\/\//i.test(source.url) && <a href={source.url} target="_blank" rel="noreferrer" aria-label={`Open ${source.provider.toLowerCase()} source`}><ArrowUpRight size={14} /></a>}</li>)}</ul>}
        <label>Website or public profile<input value={url} disabled={busy || disabled} placeholder="company.com" onChange={e => { setUrl(e.target.value); setChosen(null) }} /></label>
        <div className="crm-enrichment-source-actions"><button type="button" className="crm-button" disabled={busy || disabled || !url.trim()} onClick={() => void enrich()}>{busy ? 'Checking…' : targetId ? 'Use website' : groupId ? 'Capture and add to group' : 'Capture profile'}</button>
          {name.trim() && <button type="button" className="crm-link-button" disabled={busy || disabled} onClick={() => void discover()}>Find website</button>}
          {onCollectProfile && <button type="button" className="crm-link-button" disabled={busy || disabled} onClick={onCollectProfile}>Capture company page</button>}
        </div>
        {suggestions.map(item => <div className="crm-website-option" key={item.sourceUrl + item.url}><a href={item.sourceUrl} target="_blank" rel="noreferrer">{item.name}</a><small>{item.description}</small><button className="crm-link-button" type="button" disabled={busy || disabled} onClick={() => { setUrl(item.url); setChosen(item) }}>{item.url}</button></div>)}
      </div>
    </details>
  </section>
}
