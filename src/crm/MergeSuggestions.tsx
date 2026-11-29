import { useState } from 'react'
import { crmAll, crmCommand, crmMessage, personName, useCrmQuery } from './client.ts'
import { CrmDialog } from './CrmControls.tsx'
import { normalizeEmail, normalizeProfileUrl } from './model.ts'
import type { CrmPerson, CrmCompany } from './types.ts'
import { companyNameKey, companyNameSimilarity } from '../../server/crmCompanyNames.ts'

type Profile = CrmPerson | CrmCompany
const title = (record: Profile) => typeof record.name === 'string' ? record.name : personName(record as CrmPerson)
function findPairs(records: Profile[], company: boolean) {
  const index = new Map<string, Profile[]>()
  const pairs = new Map<string, { first: Profile; second: Profile; reasons: Set<string>; company: boolean }>()
  for (const row of records) {
    if (row.archivedAt || row.mergedIntoId) continue
    const rawName = company ? title(row) : (row.fullName || [row.firstName,row.lastName].filter(Boolean).join(' ')) as string
    const name = company ? companyNameKey(rawName) : rawName.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
    const keys = new Map<string,string>()
    if (name) keys.set('name:' + name, 'Matching name')
    const compact = name.replaceAll(' ', '')
    if (!/\d/.test(compact) && compact.length >= 6 && compact.length <= 80) {
      keys.set('similar:' + compact, 'Similar name')
      for (let i = 0; i < compact.length; i++) keys.set('similar:' + compact.slice(0,i) + compact.slice(i+1), 'Similar name')
    }
    for (const email of row.emails.map(normalizeEmail).filter(Boolean)) keys.set('email:' + email, 'Shared email')
    for (const url of row.urls.map(normalizeProfileUrl).filter(Boolean)) keys.set('url:' + url, 'Shared profile URL')
    if (company && row.domain) keys.set('domain:' + String(row.domain).toLowerCase().replace(/^www\./,''), 'Shared domain')
    for (const [key,reason] of keys) {
      const bucket = index.get(key) ?? []
      for (const other of bucket) {
        const [first, second] = row.id < other.id ? [row,other] : [other,row]
        if (Array.isArray(first.separateProfileIds) && first.separateProfileIds.includes(second.id)) continue
        const id = JSON.stringify([first.id, second.id])
        const pair = pairs.get(id) ?? { first, second, reasons: new Set<string>(), company }
        if (reason === 'Similar name' && (pair.reasons.has('Matching name') || companyNameSimilarity(title(row),title(other)) < .82)) continue
        pair.reasons.add(reason)
        pairs.set(id,pair)
      }
      bucket.push(row)
      index.set(key,bucket)
    }
  }
  return [...pairs.values()].sort((a,b) => b.reasons.size-a.reasons.size || title(a.first).localeCompare(title(b.first)))
}
async function loadPairs(_path: string, {signal}: { signal?: AbortSignal }) {
  const [people, companies] = await Promise.all([crmAll('people',signal),crmAll('companies',signal)])
  return [...findPairs(people,false), ...findPairs(companies,true)]
}
export function MergeSuggestions({writer, reviewCompanies}: {writer: boolean; reviewCompanies: (rows: CrmCompany[]) => void}) {
  const list = useCrmQuery('merge-suggestions', [], loadPairs)
  const [review,setReview] = useState<ReturnType<typeof findPairs>[number] | null>(null)
  const [limit,setLimit] = useState(50)
  const [keep,setKeep] = useState('')
  const [busy,setBusy] = useState(false), [error,setError] = useState('')
  async function decide(task: () => Promise<unknown>) {
    setBusy(true); setError('')
    try { await task(); setReview(null); list.refresh() } catch (cause) {setError(crmMessage(cause)); list.refresh()} finally {setBusy(false)}
  }
  return <section className="crm-review"><header className="crm-section-heading"><h2>Merge suggestions</h2><button className="crm-button" onClick={list.refresh}>Refresh</button></header>
    {(error || list.error) && <p role="alert">{error || list.error}</p>}
    {list.loading && <p role="status">Checking profiles…</p>}
    {!list.loading && !list.error && !list.data.length && <p>No matching profiles to review.</p>}
    <div className="crm-review-list">{list.data.slice(0,limit).map(pair => <article key={JSON.stringify([pair.company,pair.first.id,pair.second.id])}>
      <div><small>{pair.company ? 'Companies' : 'People'}</small><h3>{title(pair.first)} · {title(pair.second)}</h3><p>{[...pair.reasons].join(' · ')}</p></div>
      <button className="crm-button" disabled={!writer || busy} onClick={() => { setError(''); if (pair.company) reviewCompanies([pair.first,pair.second] as CrmCompany[]); else {setReview(pair);setKeep(pair.first.id)} }}>Review merge</button>
      <button className="crm-button" disabled={!writer || busy} onClick={() => void decide(() => crmCommand({operation:'update',collection:pair.company?'companies':'people',id:pair.first.id,expectedRecordRevision:pair.first.revision,patch:{separateProfileIds:[...(Array.isArray(pair.first.separateProfileIds)?pair.first.separateProfileIds:[]),pair.second.id]}}))}>Keep separate</button>
    </article>)}</div>
    {list.data.length>limit && <button className="crm-button" onClick={()=>setLimit(limit+50)}>Show more suggestions</button>}
    {review && <CrmDialog title="Choose the profile to keep" onClose={() => setReview(null)}>
      {[review.first,review.second].map(person => <label key={person.id} className="crm-merge-choice"><input type="radio" name="keep-profile" checked={keep===person.id} onChange={() => setKeep(person.id)}/>{title(person)} · {[person.jobTitle,...person.emails,...person.urls].filter(Boolean).join(' · ')}</label>)}
      {error && <p role="alert">{error}</p>}
      <button className="crm-button" disabled={busy || !writer} onClick={() => void decide(() => crmCommand({operation:'merge', survivorId:keep, duplicateIds:[keep===review.first.id?review.second.id:review.first.id], expectedRevisions:{[review.first.id]:review.first.revision,[review.second.id]:review.second.revision}}))}>Merge into selected profile</button>
    </CrmDialog>}
  </section>
}
