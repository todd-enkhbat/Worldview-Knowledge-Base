import './mentionOptions.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { topicHref } from '../reading/topics.ts'
import { crmMentionHref } from './crmMentionModel.ts'

export function MentionOptions({ scope }: { scope: HTMLElement | null }) {
  const [anchor, setAnchor] = useState<HTMLAnchorElement | null>(null)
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
      ? event.target.closest<HTMLAnchorElement>('a[data-crm-company], a[data-crm-person], a[data-writing-thinker]') : null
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
    window.addEventListener('scroll', close, { signal, capture: true })
    return () => { cancel(); listeners.abort() }
  }, [scope, cancel, close, leave])

  if (!anchor?.isConnected) return null
  const rect = anchor.getBoundingClientRect()
  const { crmCompany, crmPerson, writingThinker } = anchor.dataset
  const kind = crmCompany ? 'Company' : crmPerson ? 'Person' : 'Philosopher'
  const href = writingThinker ? topicHref(writingThinker) : crmMentionHref((crmCompany || crmPerson)!, !!crmCompany)
  const passagesHref = href + (writingThinker ? '&tab=mentions' : '&pane=mentions')
  const width = Math.min(240, innerWidth - 12)
  const left = Math.max(6, Math.min(rect.left, innerWidth - width - 6))
  const above = innerHeight - rect.bottom < 130 && rect.top > innerHeight - rect.bottom
  const placement = above ? { bottom: innerHeight - rect.top + 3 } : { top: rect.bottom + 3 }
  return createPortal(
    <div ref={menu} role="group" aria-label={kind + ' mention options'} className="mention-options"
      onPointerEnter={cancel} onPointerLeave={leave} style={{ left, width, ...placement }}>
      <a href={href}>Open {kind.toLowerCase()} profile</a>
      <a href={passagesHref}>View mentioned passages</a>
    </div>,
    anchor.closest('dialog[open]') ?? document.body,
  )
}
