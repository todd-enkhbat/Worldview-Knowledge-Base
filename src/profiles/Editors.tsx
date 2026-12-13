import { useState, type FormEvent } from 'react'
import { LinkSimple, PencilSimple, Plus, X } from '@phosphor-icons/react'
import { useRepoStatus } from '../data/repo.ts'
import { createTopic, saveNameFile, useReading } from '../reading/store.ts'
import { eras, type ProfileFacts } from '../reading/types.ts'
import { thinkerNameKey } from '../reading/thinkerIdentity.ts'
import { mentionName, type MentionPerson } from '../writing/crmMentionSearch.ts'
import { CrmAvatar } from '../crm/CrmControls.tsx'
import type { FileRecord } from './directory.ts'
import { Portrait } from './Artwork.tsx'
import { profileHref } from './identity.ts'

const errorText = (cause:unknown) => cause instanceof Error ? cause.message : String(cause)
export const lives = ['Living','Deceased','Unknown'] as const

export function NewFile({close,files}:{close:()=>void;files:FileRecord[]}) {
  const [error,setError] = useState('')
  const busy = useReading(s=>s.busy)
  async function create(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name')).trim(), concept = data.get('kind') === 'concept'
    const found = files.filter(f => f.name.toLowerCase() === name.toLowerCase())
    if (found.length>1) { setError('Several files have this name. Search the directory and choose the right one.'); return }
    if (found.length) {
      if (!!found[0].concept !== concept) { setError('A different kind of file uses this name. Choose a more specific name.'); return }
      close(); location.hash = profileHref(found[0].key); return
    }
    const start = location.hash
    try {
      const topic = concept ? await createTopic(name) : await saveNameFile(name)
      if (start === location.hash) { close(); location.hash = profileHref('topic:'+topic.id) }
    } catch (cause) { setError(errorText(cause)) }
  }
  return <form className="pf-editor pf-create" onSubmit={create} onKeyDown={e=>{if(e.key==='Escape')close()}}>
    <label>File type<select name="kind"><option value="person">Person</option><option value="concept">Concept</option></select></label>
    <label>Name<input name="name" autoFocus required maxLength={160} placeholder="Full name or concept" /></label>
    <button className="pf-btn pf-solid" disabled={busy}><Plus/>Create file</button>
    <button type="button" className="pf-btn" onClick={close}>Cancel</button>
    {error && <p role="alert">{error}</p>}
  </form>
}

export function FileEditor({ file, contacts, files, open }: {
  file:FileRecord; contacts:MentionPerson[];files:FileRecord[];open:(key:string)=>string
}) {
  const writer = useRepoStatus(s=>s.writer), busy = useReading(s=>s.busy)
  const [mode,setMode] = useState<'edit'|'pair'|null>(null)
  const [query,setQuery] = useState(''), [error,setError] = useState(''), [notice,setNotice] = useState('')
  const { topic, contact, name, candidates } = file
  const pinned = topic?.profile?.crmId
  const knowledge = !!(topic || file.books.length)
  const linked = knowledge && contact
  const target = !knowledge && contact
  function toggle(next: typeof mode) {
    setMode(mode === next ? null : next); setError(''); setNotice(''); setQuery('')
  }
  async function save(patch:ProfileFacts, owner = file) {
    const start = location.hash
    setError(''); setNotice('')
    try {
      const saved = await saveNameFile(owner.name, owner.topic?.id, patch)
      if (start !== location.hash) return
      setMode(null)
      setNotice(patch.crmId === null ? 'Contact unlinked.' : patch.crmId ? 'Contact linked.' : 'Details saved.')
      const next = open('topic:'+saved.id)
      if (next !== location.hash) location.hash = next
    } catch(cause) {setError(errorText(cause))}
  }
  function update(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const role = String(data.get('role')).trim()
    void save({ role: role || undefined, era:(data.get('era') || undefined) as ProfileFacts['era'], life:(data.get('life') || undefined) as ProfileFacts['life'],
      ...(target ? {crmId:target.id} : {}) })
  }
  const term = thinkerNameKey(query)
  const eligible = mode==='pair' && !target ? contacts.filter(p => p.id !== contact?.id &&
    (term ? thinkerNameKey([mentionName(p),p.jobTitle,...p.emails,...p.companyNames ?? []].join(' ')).includes(term) : candidates.includes(p))) : []
  const manual = mode==='pair' && target ? files.filter(f => (f.topic || f.books.length) && !f.topic?.profile?.crmId &&
    (term ? f.search.includes(term) : f.candidates.includes(target) || f.name === name)) : []
  return <section className="pf-identity" aria-label="File details">
    {linked && <p><LinkSimple size={16}/>{pinned ? 'Linked to' : 'Name match with'} <a href={'#/people?person='+encodeURIComponent(contact.id)}>{mentionName(contact)}</a> in CRM</p>}
    {!contact && pinned && <p>This file’s linked contact is unavailable.</p>}
    {!contact && candidates.length > 1 && <p>{candidates.length} contacts share this name. Choose one to link.</p>}
    {writer && <div className="pf-actions">
      {!topic && <button className="pf-btn" disabled={busy} onClick={()=>void save(target ? {crmId:target.id} : {})}>Start notebook</button>}
      <button className="pf-btn" aria-expanded={mode==='edit'} onClick={()=>toggle('edit')}><PencilSimple/>Edit details</button>
      {linked && !pinned && <button className="pf-btn" disabled={busy} onClick={()=>void save({crmId:contact.id})}>Confirm match</button>}
      {(linked || pinned) && <button className="pf-btn" disabled={busy} onClick={()=>void save({crmId:null})}>{pinned?'Unlink':'Keep separate'}</button>}
      {!pinned && <button className="pf-btn" aria-expanded={mode==='pair'} onClick={()=>toggle('pair')}><LinkSimple/>{target?'Link to a profile':linked?'Change match':'Link CRM contact'}</button>}
    </div>}
    {mode==='edit' && <form className="pf-editor" onSubmit={update} onKeyDown={e=>{if(e.key==='Escape')toggle(null)}}>
      <label>Role<input autoFocus name="role" maxLength={100} list="pf-roles" placeholder={file.role} defaultValue={topic?.profile?.role}/></label>
      <datalist id="pf-roles">{['Philosopher','Author','Scholar','Artist','Scientist','Character'].map(role=><option key={role}>{role}</option>)}</datalist>
      <label>Era<select name="era" defaultValue={topic?.profile?.era ?? ''}><option value="">From biography</option>{[...eras,'Unknown'].map(e=><option key={e}>{e}</option>)}</select></label>
      <label>Life status<select name="life" defaultValue={topic?.profile?.life ?? ''}><option value="">From biography</option>{lives.map(l=><option key={l}>{l}</option>)}</select></label>
      {target && <p>Saving creates a local profile linked to this CRM contact.</p>}
      <button className="pf-btn pf-solid" disabled={busy}>Save details</button><button className="pf-btn" type="button" onClick={()=>toggle(null)}>Cancel</button>
    </form>}
    {mode==='pair' && <div className="pf-pair" onKeyDown={e=>{if(e.key==='Escape')toggle(null)}}>
      <div className="pf-actions"><input autoFocus type="search" aria-label={target?'Search profiles':'Search CRM contacts'} placeholder={target?'Find a saved thinker or author':'Find a contact by name, company or email'} value={query} onChange={e=>setQuery(e.target.value)}/>
        <button className="pf-btn" aria-label="Close linking" onClick={()=>toggle(null)}><X/></button></div>
      {!eligible.length && !manual.length && <p>{term?'No available matches.':'Search to choose a match.'}</p>}
      {eligible.slice(0,8).map(p=><button disabled={busy} key={p.id} onClick={()=>void save({crmId:p.id})}>
        <CrmAvatar name={mentionName(p)} assetId={p.avatarAssetId} size={40}/><span><strong>{mentionName(p)}</strong>
        <small>{[p.jobTitle,...p.companyNames ?? [],p.emails[0]].filter(Boolean).join(' · ') || 'Contact '+p.id.slice(-6)}</small></span>Link</button>)}
      {manual.slice(0,8).map(f=><button key={f.key} disabled={busy} onClick={()=>target && void save({crmId:target.id},f)}>
        <Portrait file={f}/><span><strong>{f.name}</strong><small>{f.description || f.role}</small></span>Link</button>)}
    </div>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>
}
