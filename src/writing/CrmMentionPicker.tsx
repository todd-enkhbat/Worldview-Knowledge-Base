import { Plus, LinkSimple } from '@phosphor-icons/react'
import { buildNameIndex, nameChoices, type Choice } from '../profiles/mentionIndex.ts'
import { thinkerPortrait } from '../reading/thinkerPortraits.ts'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { CrmAvatar } from '../crm/CrmControls.tsx'
import { crmGet } from '../crm/client.ts'
import { subscribeRepo } from '../data/repo.ts'
import { mentionName, type MentionPerson } from './crmMentionSearch.ts'
import { useBookshelf } from '../bookshelf/store.ts'
import { saveNameFile, useReading } from '../reading/store.ts'
import { mentionQuery } from './crmMentionModel.ts'

type Query = NonNullable<ReturnType<typeof mentionQuery>>
export type ReferenceChoice = { label: string; href: string; kind: string }
type MentionChoice = Choice & { reference?: string }
export function CrmMentionPicker({ editor, references }: { editor: Editor; references?: ReferenceChoice[] }) {
  const id = useId(), [query, setQuery] = useState<Query | null>(null), [index, setIndex] = useState<MentionPerson[]>([]), [loading, setLoading] = useState(true), [reload, setReload] = useState(0), [selected, setSelected] = useState(0), [message, setMessage] = useState(''), [position, setPosition] = useState({ top: 0, left: 0 })
  const books = useBookshelf(state => state.books)
  const [thinkerError, setThinkerError] = useState('')
  const inserting = useRef(false)
  const topics = useReading(state => state.topics)
  const roster = useMemo(() => buildNameIndex(topics, books, index), [topics, books, index])
  const people = useMemo<MentionChoice[]>(() => {
    if (!query) return []
    const names = nameChoices(roster, query.query, query.thinker)
    if (!references || query.thinker) return names
    const term = query.query.trim().toLowerCase()
    const files = references.filter(row => row.label.toLowerCase().includes(term))
      .sort((a,b) => a.label.toLowerCase().indexOf(term) - b.label.toLowerCase().indexOf(term))
      .slice(0, 8).map(row => ({ id: row.href, reference: row.href, fullName: row.label, firstName: '', lastName: '', emails: [], jobTitle: row.kind }))
    return [...names.filter(n => !n.create), ...files, ...names.filter(n => n.create)]
  }, [roster, query, references])
  const live = useRef({ query, people, selected }), dismissed = useRef('')
  live.current = { query, people, selected }
  async function insert(person: MentionChoice) {
    const range = live.current.query, current = mentionQuery(editor)
    if (!range || !current || current.from !== range.from || current.to !== range.to || current.query !== range.query || current.thinker !== range.thinker || !live.current.people.includes(person) || !editor.isEditable) return
    if (person.reference) {
      editor.chain().focus().insertContentAt({ from: current.from, to: current.to }, [
        { type: 'text', text: '@' + person.fullName, marks: [{ type: 'writingMaterialLink', attrs: { kind: 'reference', id: person.reference } }] },
        { type: 'text', text: ' ' },
      ]).run()
      setQuery(null)
      return
    }
    const file = person.file
    // Use the original CRM atom for a private contact without a knowledge file, even from @@.
    if (!person.company && (current.thinker ? !file?.contact || file.topic || file.books.length : file && !file.contact)) {
      if (inserting.current) return
      inserting.current = true
      setThinkerError('')
      try {
        const topic = file?.topic ?? await saveNameFile(file?.name ?? person.fullName)
        if (editor.isDestroyed || !editor.isEditable || JSON.stringify(mentionQuery(editor)) !== JSON.stringify(current)) return
        editor.chain().focus().insertContentAt({ from: current.from, to: current.to }, [{ type: 'writingTopicLink', attrs: { topicId: topic.id, label: topic.name, thinker: true, mentionId: crypto.randomUUID() } }, { type: 'text', text: ' ' }]).run()
        setQuery(null)
      } catch (cause) { setThinkerError(cause instanceof Error ? cause.message : 'Could not save this profile. Choose the name again to retry.') }
      finally { inserting.current = false }
      return
    }
    editor.chain().focus().insertContentAt({ from: range.from, to: range.to }, [{ type: person.company ? 'crmCompanyMention' : 'crmMention', attrs: { mentionId: crypto.randomUUID(), [person.company ? 'companyId' : 'personId']: person.id, label: mentionName(person).slice(0, 300) } }, { type: 'text', text: ' ' }]).run()
    setQuery(null)
  }
  const insertRef = useRef(insert); insertRef.current = insert
  useEffect(() => {
    const dom = editor.view.dom
    const refresh = () => {
      const next = editor.isEditable ? mentionQuery(editor) : null
      const signature = next ? `${next.from}:${next.to}:${next.query}` : ''
      if (!next) dismissed.current = ''
      if (next && signature === dismissed.current) return
      setQuery(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
      if (next) {
        try { const at = editor.view.coordsAtPos(next.to); setPosition({ top: Math.max(8, Math.min(window.innerHeight - 320, at.bottom + 8)), left: Math.max(8, Math.min(window.innerWidth - 330, at.left)) }) } catch { /* Browser layout is not ready yet. */ }
      }
    }
    const key = (event: KeyboardEvent) => {
      const state = live.current
      if (!state.query || event.isComposing || !['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) return
      if (event.key === 'Escape') { dismissed.current = `${state.query.from}:${state.query.to}:${state.query.query}`; setQuery(null) }
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { const next = (state.selected + (event.key === 'ArrowDown' ? 1 : -1) + Math.max(1, state.people.length)) % Math.max(1, state.people.length); live.current.selected = next; setSelected(next) }
      else if (state.people[state.selected]) insertRef.current(state.people[state.selected])
      else return
      event.preventDefault(); event.stopImmediatePropagation()
    }
    const blur = () => setQuery(null)
    editor.on('transaction', refresh); editor.on('blur', blur); dom.addEventListener('keydown', key, true)
    return () => { editor.off('transaction', refresh); editor.off('blur', blur); dom.removeEventListener('keydown', key, true); dom.removeAttribute('aria-controls'); dom.removeAttribute('aria-expanded'); dom.removeAttribute('aria-activedescendant') }
  }, [editor])
  useEffect(() => {
    const changed = () => { live.current.people = []; setIndex([]); setReload(value => value + 1) }
    window.addEventListener('worldview:crm-changed', changed)
    const stop = subscribeRepo(change => { if (change.type === 'wipe' || change.type === 'import' || change.type === 'kv' && change.keys.includes('crm.v1')) changed() })
    return () => { window.removeEventListener('worldview:crm-changed', changed); stop() }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    let timedOut = false, alive = true
    setLoading(true); setMessage('')
    const timeout = setTimeout(() => { if (!alive) return; timedOut = true; controller.abort(); setLoading(false); setMessage('Contact search took too long. Retry to reconnect.') }, 4000)
    void crmGet<{ rows: MentionPerson[]; companies?: {id:string;name:string}[] }>('mention-people', { signal: controller.signal }).then(page => {
      if (!alive || controller.signal.aborted) return
      setIndex([...page.rows,...(page.companies ?? []).map(c=>({id:c.id,company:true,fullName:c.name,firstName:"",lastName:"",emails:[],jobTitle:"Company"}))]); setLoading(false)
    }).catch(error => { if (alive && (!controller.signal.aborted || timedOut)) { setLoading(false); setMessage(timedOut ? 'Contact search took too long. Retry to reconnect.' : error instanceof Error ? error.message : 'CRM is unavailable.') } }).finally(() => clearTimeout(timeout))
    return () => { alive = false; clearTimeout(timeout); controller.abort() }
  }, [reload])
  useEffect(() => { live.current.selected = 0; setSelected(0); setThinkerError('') }, [query?.query, query?.from, query?.thinker])
  useEffect(() => {
    const dom = editor.view.dom
    if (query) { dom.setAttribute('aria-controls', id); dom.setAttribute('aria-expanded', 'true'); if (selected < people.length) dom.setAttribute('aria-activedescendant', `${id}-${selected}`); else dom.removeAttribute('aria-activedescendant') }
    else { dom.removeAttribute('aria-controls'); dom.removeAttribute('aria-expanded'); dom.removeAttribute('aria-activedescendant') }
  }, [editor, query, people.length, selected, id])
  useEffect(() => {
    if (!query) return
    function reposition() {
      if (editor.isDestroyed || !query) return
      const at = editor.view.coordsAtPos(query.to)
      setPosition({ top: Math.max(8, Math.min(window.innerHeight - 320, at.bottom + 8)), left: Math.max(8, Math.min(window.innerWidth - 330, at.left)) })
    }
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [editor, query])
  useEffect(() => {
    if (query) document.getElementById(id + '-' + selected)?.scrollIntoView?.({ block: 'nearest' })
  }, [query, selected, id])
  if (!query) return null
  return createPortal(<div className="writing-crm-picker" style={{ top: position.top, left: position.left }} onMouseDown={event => event.preventDefault()}><header>{query.thinker ? 'Profiles & contacts' : references ? 'People, topics & files' : 'People & companies'} <small>↑ ↓ · Enter · Esc</small></header><div id={id} role="listbox" aria-label={query.thinker ? 'Mention an author, thinker or character' : 'Mention a person or company'}>{people.map((person, index) => <button type="button" role="option" aria-selected={selected === index} id={`${id}-${index}`} key={(('company' in person && person.company) ? 'company:' : 'person:')+person.id} onMouseEnter={() => { live.current.selected = index; setSelected(index) }} onClick={() => insert(person)}>
      {person.reference ? <LinkSimple size={20}/> : person.create ? <Plus aria-hidden="true" size={20} style={{ flex: '0 0 32px' }} /> : (person.file?.topic?.portrait || (!person.avatarAssetId && (query.thinker || !person.file?.contact) && !person.company)) ? <ThinkerIcon name={person.file?.name ?? person.fullName} /> : <CrmAvatar name={mentionName(person)} assetId={person.avatarAssetId} size={32} />}
      <span><strong style={{ overflowWrap: 'anywhere' }}>{person.create ? `Create profile “${mentionName(person)}”` : mentionName(person)}</strong>{!person.create && <small>{person.jobTitle || person.emails[0] || 'CRM contact'}</small>}</span>
    </button>)}</div>{!query.thinker && loading && !people.length && <p role="status">Opening your contacts…</p>}{!query.thinker && !loading && !message && !people.length && <p role="status">No person or company matches “{query.query.trim()}”. <a href="#/people">Open CRM to add them</a></p>}{thinkerError && <p role="alert">{thinkerError}</p>}{message && <p role="alert">{message}<button type="button" onClick={() => setReload(value => value + 1)}>Retry search</button></p>}</div>, editor.view.dom.closest('dialog[open]') ?? document.body)
}

function ThinkerIcon({name}: {name:string}) {
  const topic = useReading(state => state.topics.find(topic => topic.thinker && topic.name===name))
  const image = topic?.portrait || (!topic?.skipPortraitLookup && thinkerPortrait(name,topic?.wikidataId)?.image)
  return image ? <img width={32} height={32} style={{borderRadius:'50%',objectFit:'cover'}} alt="" src={image}/> : <span aria-hidden="true">✒</span>
}
