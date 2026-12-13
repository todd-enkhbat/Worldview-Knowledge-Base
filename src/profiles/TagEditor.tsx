import { useLayoutEffect, useRef, useState } from 'react'
import { crmCommand } from '../crm/client.ts'
import { Plus, X } from '@phosphor-icons/react'
import { updateProfileTags, useReading } from '../reading/store.ts'
import type { FileRecord } from './directory.ts'
import { tagKey, uniqueTags } from './tags.ts'

export function TagEditor({file, options, people, close}:{file:FileRecord; options:string[]; people:boolean; close:()=>void}) {
  const modal=useRef<HTMLDialogElement>(null), input=useRef<HTMLInputElement>(null)
  const [text,setText]=useState(''), [notice,setNotice]=useState(''), [error,setError]=useState('')
  const [saving,setSaving]=useState(false)
  const [crm,setCrm]=useState(!!file.contact && (people || !file.category.includes('authors')))
  const busy=useReading(s=>s.busy) || saving
  const labels=crm ? file.contact?.tags ?? [] : file.localTags
  useLayoutEffect(()=>{
    const dialog=modal.current
    dialog?.showModal()
    input.current?.focus()
    return ()=>dialog?.close()
  },[])
  const has=(tag:string)=>labels.some(label=>tagKey(tag)===tagKey(label))
  const suggestions=options.filter(tag=>!has(tag) && tagKey(tag).includes(tagKey(text))).slice(0,8)
  async function save(value:string,remove?:string) {
    setError(''); setNotice('')
    const add=uniqueTags(value.split(',')).filter(tag=>!has(tag))
    if (!remove && !add.length) { setError('Enter a new tag or choose one below.'); return }
    try {
      setSaving(true)
      if (crm) {
        const person=file.contact
        if (!person || person.revision===undefined || !person.tags) throw new Error('Refresh your contacts before editing tags.')
        const tags=remove ? person.tags.filter(t=>tagKey(t)!==tagKey(remove)) : [...person.tags,...add]
        if (add.some(tag=>tag.length>48)) throw new Error('Use 48 characters or fewer per tag.')
        await crmCommand({operation:'update',collection:'people',id:person.id,expectedRecordRevision:person.revision,patch:{tags}})
      } else await updateProfileTags(file.key,file.tagKeys,add,remove)
      if (!remove) setText('')
      setNotice(remove?'Removed '+remove:'Added '+add.join(', '))
      input.current?.focus()
    } catch (cause) { setError(cause instanceof Error?cause.message:String(cause)) } finally { setSaving(false) }
  }
  return <dialog className="pf-tag-editor" ref={modal} aria-labelledby="pf-tag-heading" onCancel={e=>{e.preventDefault();close()}}>
    <header><h3 id="pf-tag-heading">Tags for {file.name}</h3><button aria-label="Close tags" onClick={close}><X size={18}/></button></header>
    {file.category.includes('linked') && <select aria-label="Save tags to" disabled={busy} value={crm?'crm':'profile'} onChange={e=>{setCrm(e.target.value==='crm');setError('');setNotice('')}}>
      <option value="profile">@@ Author profile</option><option value="crm">@ CRM contact</option>
    </select>}
    {!!labels.length && <div className="pf-tags">{labels.map(tag=><button key={tag} aria-label={'Remove tag '+tag} disabled={busy} onClick={()=>void save('',tag)}>{tag}<X size={13}/></button>)}</div>}
    <form onSubmit={e=>{e.preventDefault();void save(text)}}>
      <label htmlFor="pf-new-tag">Add tags, separated by commas</label>
      <input ref={input} id="pf-new-tag" autoComplete="off" value={text} onChange={e=>{setText(e.target.value);setError('');setNotice('')}} placeholder="New tag…"/>
      <button className="pf-btn pf-solid" disabled={!text.trim() || busy}>Add</button>
    </form>
    {!!suggestions.length && <div className="pf-tags">{suggestions.map(tag=><button disabled={busy} key={tag} onClick={()=>void save(tag)}><Plus size={14}/>{tag}</button>)}</div>}
    <footer>{error?<span role="alert">{error}</span>:<span role="status">{notice}</span>}<button className="pf-btn" onClick={close}>Done</button></footer>
  </dialog>
}
