import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { CrmAvatar } from '../crm/CrmControls.tsx'
import { crmGet } from '../crm/client.ts'
import { subscribeRepo } from '../data/repo.ts'
import { mentionName, searchMentionPeople, type MentionPerson } from './crmMentionSearch.ts'
import { mentionQuery } from './crmMentionModel.ts'

type Query = NonNullable<ReturnType<typeof mentionQuery>>
export function CrmMentionPicker({ editor }: { editor: Editor }) {
  const id = useId(), [query, setQuery] = useState<Query | null>(null), [index, setIndex] = useState<MentionPerson[]>([]), [loading, setLoading] = useState(true), [reload, setReload] = useState(0), [selected, setSelected] = useState(0), [message, setMessage] = useState(''), [position, setPosition] = useState({ top: 0, left: 0 })
  const people = useMemo(() => searchMentionPeople(index, query?.query ?? ''), [index, query?.query])
  const live = useRef({ query, people, selected }), dismissed = useRef('')
  live.current = { query, people, selected }
  function insert(person: MentionPerson) {
    const range = live.current.query, current = mentionQuery(editor)
    if (!range || !current || current.from !== range.from || current.to !== range.to || current.query !== range.query || !live.current.people.some(row => row.id === person.id) || !editor.isEditable) return
    editor.chain().focus().insertContentAt({ from: range.from, to: range.to }, [{ type: 'crmMention', attrs: { personId: person.id, label: mentionName(person).slice(0, 300) } }, { type: 'text', text: ' ' }]).run()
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
    const changed = () => { setIndex([]); setReload(value => value + 1) }
    window.addEventListener('worldview:crm-changed', changed)
    const stop = subscribeRepo(change => { if (change.type === 'wipe' || change.type === 'import' || change.type === 'kv' && change.keys.includes('crm.v1')) changed() })
    return () => { window.removeEventListener('worldview:crm-changed', changed); stop() }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    let timedOut = false, alive = true
    setLoading(true); setMessage('')
    const timeout = setTimeout(() => { if (!alive) return; timedOut = true; controller.abort(); setLoading(false); setMessage('Contact search took too long. Retry to reconnect.') }, 4000)
    void crmGet<{ rows: MentionPerson[] }>('mention-people', { signal: controller.signal }).then(page => {
      if (!alive || controller.signal.aborted) return
      setIndex(page.rows); setLoading(false)
    }).catch(error => { if (alive && (!controller.signal.aborted || timedOut)) { setLoading(false); setMessage(timedOut ? 'Contact search took too long. Retry to reconnect.' : error instanceof Error ? error.message : 'CRM is unavailable.') } }).finally(() => clearTimeout(timeout))
    return () => { alive = false; clearTimeout(timeout); controller.abort() }
  }, [reload])
  useEffect(() => { live.current.selected = 0; setSelected(0) }, [query?.query, query?.from])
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
  if (!query) return null
  return createPortal(<div className="writing-crm-picker" style={{ top: position.top, left: position.left }} onMouseDown={event => event.preventDefault()}><header>People in your CRM <small>↑ ↓ · Enter · Esc</small></header><div id={id} role="listbox" aria-label="Mention a CRM contact">{people.map((person, index) => <button type="button" role="option" aria-selected={selected === index} id={`${id}-${index}`} key={person.id} onMouseEnter={() => { live.current.selected = index; setSelected(index) }} onClick={() => insert(person)}><CrmAvatar name={mentionName(person)} assetId={person.avatarAssetId} size={32} /><span><strong>{mentionName(person)}</strong><small>{person.jobTitle || person.emails[0] || 'CRM contact'}</small></span></button>)}</div>{loading && !people.length && <p role="status">Opening your contacts…</p>}{!loading && !message && !people.length && <p role="status">No saved contact matches “{query.query.trim()}”. <a href="#/people">Open CRM to add them</a></p>}{message && <p role="alert">{message}<button type="button" onClick={() => setReload(value => value + 1)}>Retry search</button></p>}</div>, editor.view.dom.closest('dialog[open]') ?? document.body)
}
