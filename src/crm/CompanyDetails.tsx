import { useState, type FormEvent } from 'react'
import { ArrowUpRight, PencilSimple } from '@phosphor-icons/react'
import { crmCommand, crmMessage } from './client.ts'
import { ContactChannelFields } from './ContactChannelFields.tsx'
import { normalizeChannels } from './contactChannels.ts'
import { safeProfileUrl } from './socialProfiles.tsx'
import { WebsiteEnrichment } from './WebsiteEnrichment.tsx'
import type { CrmCompany, CrmGroup } from './types.ts'
import './companyDetails.css'

type Draft = Pick<CrmCompany, 'name' | 'description' | 'domain' | 'industry' | 'emails' | 'phones' | 'urls' | 'tagline' | 'location' | 'organizationType'>
const draftFor = (record: CrmCompany): Draft => ({ name: record.name, description: record.description, domain: record.domain, industry: record.industry, emails: record.emails, phones: record.phones, urls: record.urls, tagline: record.tagline || '', location: record.location || '', organizationType: record.organizationType || 'company' })
const siteUrl = (value: string) => safeProfileUrl(/^https?:\/\//i.test(value) ? value : 'https://' + value)

export function CompanyDetails({ company, groups, disabled, onChanged, onCollectProfile }: { company: CrmCompany; groups: CrmGroup[]; disabled: boolean; onChanged: () => void; onCollectProfile?: () => void }) {
  const [editing, setEditing] = useState<{ draft: Draft; revision: number } | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const stale = !!editing && editing.revision !== company.revision
  const startEditing = () => { setEditing({ draft: draftFor(company), revision: company.revision }); setError('') }
  const change = <K extends keyof Draft>(field: K, value: Draft[K]) => setEditing(old => old && ({ ...old, draft: { ...old.draft, [field]: value } }))
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!editing || busy || disabled || stale) return
    setBusy(true); setError('')
    try {
      const draft = editing.draft
      const patch: Record<string, unknown> = { ...draft, name: draft.name.trim() }
      for (const kind of ['emails', 'phones', 'urls'] as const) {
        if (JSON.stringify(draft[kind]) === JSON.stringify(company[kind])) delete patch[kind]
        else patch[kind] = normalizeChannels(kind, draft[kind])
      }
      await crmCommand({ operation: 'update', collection: 'companies', id: company.id, expectedRecordRevision: editing.revision, patch })
      setEditing(null); onChanged()
    } catch (cause) { setError(crmMessage(cause)) } finally { setBusy(false) }
  }
  if (editing) {
    const draft = editing.draft
    return <form className="crm-form crm-company-edit" aria-label="Edit company details" onSubmit={event => void save(event)}>
      <h3>Edit details</h3>
      {stale && <div className="crm-company-conflict" role="status">This company was updated. Your edits are still here.<button type="button" className="crm-link-button" onClick={startEditing}>Load latest details</button></div>}
      <fieldset disabled={disabled || busy}>
        <label className="is-wide">Name<input autoFocus required value={draft.name} onChange={e => change('name', e.target.value)} /></label>
        <label className="is-wide">Tagline<input value={draft.tagline} placeholder="A short introduction" onChange={e => change('tagline', e.target.value)} /></label>
        <label>Organization type<select value={draft.organizationType} onChange={e => change('organizationType', e.target.value as CrmCompany['organizationType'])}>{['company', 'school', 'university', 'nonprofit', 'community', 'other'].map(type => <option key={type} value={type}>{type[0].toUpperCase() + type.slice(1)}</option>)}</select></label>
        <label>Industry<input value={draft.industry} onChange={e => change('industry', e.target.value)} /></label>
        <label>Website domain<input value={draft.domain} placeholder="company.com" onChange={e => change('domain', e.target.value)} /></label>
        <label>Location<input value={draft.location} onChange={e => change('location', e.target.value)} /></label>
        <label className="is-wide">Description<textarea rows={3} value={draft.description} onChange={e => change('description', e.target.value)} /></label>
        <div className="crm-company-edit-channels is-wide"><h4>Contact details</h4>{(['urls', 'emails', 'phones'] as const).map(kind => <div key={kind}><span>{kind === 'urls' ? 'Websites & profiles' : kind === 'emails' ? 'Email addresses' : 'Phone numbers'}</span><ContactChannelFields kind={kind} value={draft[kind]} onChange={values => change(kind, values)} /></div>)}</div>
      </fieldset>
      {error && <p className="crm-error" role="alert">{error}</p>}
      <footer><button type="button" className="crm-button" disabled={busy} onClick={() => { setEditing(null); setError('') }}>Cancel</button><button type="submit" className="crm-button is-primary" disabled={disabled || busy || stale || !draft.name.trim()}>{busy ? 'Saving…' : 'Save changes'}</button></footer>
    </form>
  }
  const websites = [...new Map([company.domain, ...company.urls].filter(Boolean).map(siteUrl).filter(Boolean).map(url => [url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, ''), url])).values()]
  return <div className="crm-company-overview">
    <div className="crm-company-actions"><WebsiteEnrichment toolbarStart={<button type="button" className="crm-button" disabled={disabled} onClick={startEditing}><PencilSimple size={15} />Edit details</button>} name={company.name} targetId={company.id} type="company" initialUrl={company.domain || company.urls[0]} disabled={disabled} onSaved={onChanged} onCollectProfile={onCollectProfile} /></div>
    {(company.tagline || company.description) && <section className="crm-company-about">{company.tagline && <p className="crm-company-tagline">{company.tagline}</p>}{company.description && company.description !== company.tagline && <p>{company.description}</p>}</section>}
    <dl className="crm-company-facts">{[['Industry', company.industry], ['Location', company.location]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || <button type="button" disabled={disabled} onClick={startEditing}>Add {label!.toLowerCase()}</button>}</dd></div>)}{company.organizationType && company.organizationType !== 'company' && <div><dt>Type</dt><dd>{company.organizationType}</dd></div>}</dl>
    <section className="crm-company-channel-list"><h3>Contact details</h3>{websites.map(url => <a href={url} key={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '')}<ArrowUpRight size={13} /></a>)}{company.emails.map(email => <a href={'mailto:' + encodeURIComponent(email)} key={email}>{email}</a>)}{company.phones.map(phone => <a href={'tel:' + phone.replace(/[^+\d]/g, '')} key={phone}>{phone}</a>)}{!websites.length && !company.emails.length && !company.phones.length && <p>No contact details yet.</p>}<button type="button" className="crm-link-button" disabled={disabled} onClick={startEditing}>Edit contact details</button></section>
    {!!groups.length && <section className="crm-company-memberships"><h3>Groups</h3><ul>{groups.map(group => <li key={group.id}>{group.name}</li>)}</ul></section>}
  </div>
}
