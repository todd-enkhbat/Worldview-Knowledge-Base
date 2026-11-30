import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { crmMentionHref } from './crmMentionModel.ts'

export function CompanyMentionOptions({ editor }: { editor: Editor }) {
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
    const dom = editor.view.dom
    const target = (event: Event) => event.target instanceof Element && dom.contains(event.target)
      ? event.target.closest<HTMLAnchorElement>('a[data-crm-company]') : null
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
  }, [editor, cancel, close, leave])

  if (!anchor?.isConnected) return null
  const rect = anchor.getBoundingClientRect()
  const href = crmMentionHref(anchor.dataset.crmCompany!, true)
  const left = Math.max(6, Math.min(rect.left, innerWidth - 206))
  const top = rect.bottom + 90 < innerHeight ? rect.bottom + 3 : Math.max(4, rect.top - 85)
  return createPortal(
    <div ref={menu} role="group" aria-label="Company mention options" className="company-mention-options"
      onPointerEnter={cancel} onPointerLeave={leave} style={{ left, top }}>
      <a href={href}>Open company profile</a>
      <a href={href + '&pane=mentions'}>View mentioned passages</a>
    </div>,
    anchor.closest('dialog[open]') ?? document.body,
  )
}
