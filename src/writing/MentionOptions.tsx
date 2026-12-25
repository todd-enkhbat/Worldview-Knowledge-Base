import { materialHref } from './materialHref.ts'
import { useBookshelfCover } from '../bookshelf/useCover.ts'
import { useBookshelf } from '../bookshelf/store.ts'
import './mentionOptions.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { topicHref } from '../reading/topics.ts'
import { crmMentionHref } from './crmMentionModel.ts'

import { OrganizationMark } from '../crm/CompanyProfile.tsx'
import type { CrmCompany } from '../crm/types.ts'
import { CrmAvatar } from '../crm/CrmControls.tsx'
import { personName, useCrmQuery, type CrmDetail } from '../crm/client.ts'
import { useReading } from '../reading/store.ts'
import { thinkerPortrait } from '../reading/thinkerPortraits.ts'

function MaterialHeader({id,label}:{id:string;label:string}) {
  const book=useBookshelf(state=>state.books.find(book=>book.id===id))
  const {url:cover}=useBookshelfCover(book?.coverAssetId??null)
  return <div className="mention-identity">{cover&&<img src={cover} alt="" style={{width:36,height:50,objectFit:'contain'}}/>}<div><strong>{book?.title||label}</strong>{book&&<small style={{display:'block'}}>{book.authors.join(', ')}</small>}</div></div>
}
function ContactHeader({ id, label }: { id: string; label: string }) {
  const { data } = useCrmQuery<CrmDetail | null>('people/' + encodeURIComponent(id), null)
  const contact = data?.record
  const name = contact ? personName(contact) : label
  return <div className="mention-identity">
    <CrmAvatar name={name} assetId={contact?.avatarAssetId} size={44} />
    <strong>{name}</strong>
  </div>
}

function CompanyHeader({ id, label }: { id: string; label: string }) {
  const { data } = useCrmQuery<CrmDetail<CrmCompany> | null>('companies/' + encodeURIComponent(id), null)
  const company = data?.record
  const name = company?.name || label
  return <div className="mention-identity">
    <OrganizationMark company={company} name={name} size={44} />
    <strong>{name}</strong>
  </div>
}

function ThinkerHeader({ id, label }: { id: string; label: string }) {
  const topic = useReading(state => state.topics.find(entry => entry.id === id || entry.previousIds?.includes(id)))
  const name = topic?.name || label
  const image = topic?.portrait || (!topic?.skipPortraitLookup && thinkerPortrait(name,topic?.wikidataId)?.image)
  const [failed, setFailed] = useState<string>()
  return <div className="mention-identity">
    {image && image !== failed
      ? <img className="mention-portrait" alt="" src={image} onError={() => setFailed(image)} />
      : <CrmAvatar name={name} size={44} />}
    <strong>{name}</strong>
  </div>
}

export function MentionOptions({ scope }: { scope: HTMLElement | null }) {
  const [anchor, setAnchor] = useState<HTMLAnchorElement | null>(null)
  const [, updatePlacement] = useState(0)
  const origin = useRef<HTMLAnchorElement | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cancel = useCallback(() => clearTimeout(timer.current), [])
  const close = useCallback(() => { cancel(); setAnchor(null) }, [cancel])
  const leave = useCallback(() => {
    cancel()
    timer.current = setTimeout(() => {
      if (!menu.current?.contains(document.activeElement)) close()
    }, 220)
  }, [cancel, close])

  useEffect(() => {
    const dom = scope
    if (!dom) return
    const target = (event: Event) => event.target instanceof Element && dom.contains(event.target)
      ? event.target.closest<HTMLAnchorElement>('a[data-crm-company], a[data-crm-person], a[data-writing-thinker], a[data-writing-material]:not([data-material-kind="reference"])') : null
    const open = (event: Event) => {
      const link = target(event)
      if (!link) return
      cancel()
      origin.current = link
      setAnchor(link)
    }
    const activate = (event: Event) => {
      if (!target(event)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      open(event)
      requestAnimationFrame(() => menu.current?.querySelector('a')?.focus({ preventScroll: true }))
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') activate(event)
    }
    const out = (event: Event) => { if (target(event)) leave() }
    const outside = (event: Event) => {
      if (!target(event) && !menu.current?.contains(event.target as Node)) close()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !menu.current) return
      event.preventDefault()
      event.stopPropagation()
      if (menu.current.contains(document.activeElement)) origin.current?.focus({ preventScroll: true })
      close()
    }

    const listeners = new AbortController()
    const { signal } = listeners
    dom.addEventListener('beforeinput', close, { signal })
    window.addEventListener('hashchange', close, { signal })
    dom.addEventListener('pointerover', open, { signal })
    dom.addEventListener('pointerout', out, { signal })
    dom.addEventListener('focusin', open, { signal })
    dom.addEventListener('click', activate, { signal, capture: true })
    dom.addEventListener('keydown', key, { signal, capture: true })
    document.addEventListener('pointerdown', outside, { signal, capture: true })
    document.addEventListener('focusin', outside, { signal, capture: true })
    document.addEventListener('keydown', escape, { signal, capture: true })
    window.addEventListener('resize', close, { signal })
    return () => { cancel(); listeners.abort() }
  }, [scope, cancel, close, leave])

  useEffect(() => {
    if (!anchor) return
    let frame = 0
    function track() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const rect = anchor!.getBoundingClientRect()
        if (!anchor!.isConnected || rect.bottom <= 0 || rect.top >= innerHeight) close()
        else updatePlacement(value => value + 1)
      })
    }
    window.addEventListener('scroll', track, true)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', track, true) }
  }, [anchor, close])

  if (!anchor?.isConnected) return null
  const rect = anchor.getBoundingClientRect()
  const { crmCompany, crmPerson, writingThinker, writingMaterial, materialKind } = anchor.dataset
  const book = useBookshelf.getState().books.find(book=>book.id===writingMaterial)
  const kind = writingMaterial ? 'Source' : crmCompany ? 'Company' : crmPerson ? 'Person' : 'Profile'
  const href = writingMaterial ? materialHref(materialKind, writingMaterial) : writingThinker ? topicHref(writingThinker) : crmMentionHref((crmCompany || crmPerson)!, !!crmCompany)
  const passagesHref = href + (writingThinker ? '&tab=mentions' : '&pane=mentions')
  const width = Math.min(240, innerWidth - 12)
  const left = Math.max(6, Math.min(rect.left, innerWidth - width - 6))
  const label = (anchor.textContent || '').replace(/^@+/, '').trim()
  const above = innerHeight - rect.bottom < 200 && rect.top > innerHeight - rect.bottom
  const placement = above ? { bottom: innerHeight - rect.top + 3 } : { top: rect.bottom + 3 }
  return createPortal(
    <div ref={menu} role="group" aria-label={kind + ' mention options'} className="mention-options"
      onPointerEnter={cancel} onPointerLeave={leave} style={{ left, width, ...placement }}>
      {crmCompany && <CompanyHeader key={crmCompany} id={crmCompany} label={label} />}
      {crmPerson && <ContactHeader key={crmPerson} id={crmPerson} label={label} />}
      {writingThinker && <ThinkerHeader key={writingThinker} id={writingThinker} label={label} />}
      {writingMaterial && materialKind !== 'reference' && <MaterialHeader id={writingMaterial} label={label}/>}
      <a href={writingMaterial && book?.sourceId ? '#/library?source='+encodeURIComponent(book.sourceId) : href}>{writingMaterial ? 'Open source' : writingThinker ? 'Open profile' : 'Open '+kind.toLowerCase()+' profile'}</a>
      {(crmPerson || writingThinker) && <a href={'#/profiles?file='+encodeURIComponent(crmPerson ? 'crm:'+crmPerson : 'topic:'+writingThinker)}>Open name file</a>}
      {writingMaterial ? <a href={materialKind==='book' ? href : book?.sourceId ? '#/library?source='+encodeURIComponent(book.sourceId) : href}>Open notes</a> : <a href={passagesHref}>View mentioned passages</a>}
    </div>,
    anchor.closest('dialog[open]') ?? document.body,
  )
}
