/** One menu behavior for the desktop workspace, companion, and browser Reader. */
const activeMenus = new WeakMap()
let sequence = 0
export function bindActionMenu({ target, trigger, label = 'Actions', items }) {
  const doc = target.ownerDocument, win = doc.defaultView
  let dismiss = null
  trigger.classList.add('wv-action-trigger')
  trigger.setAttribute('aria-label', label)
  trigger.setAttribute('aria-haspopup', 'menu')
  trigger.setAttribute('aria-expanded', 'false')
  const editable = event => event.target?.closest?.('input,textarea,select,[contenteditable="true"]')
  function open(event, anchored = false) {
    if (trigger.disabled) return
    const actions = typeof items === 'function' ? items() : items
    if (!actions.some(item => !item.disabled)) return
    event?.preventDefault(); event?.stopPropagation()
    activeMenus.get(doc)?.(false)
    const menu = doc.createElement('div')
    menu.id = 'wv-actions-' + ++sequence
    menu.className = 'wv-action-menu'
    menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', label)
    const focusReturn = doc.activeElement
    let anchorObserver
    const close = (restoreFocus = true) => {
      anchorObserver?.disconnect()
      menu.remove(); trigger.setAttribute('aria-expanded', 'false'); trigger.removeAttribute('aria-controls')
      doc.removeEventListener('pointerdown', outside, true); doc.removeEventListener('keydown', keyboard, true)
      doc.removeEventListener('scroll', reposition, true)
      win?.removeEventListener('resize', reposition)
      win?.visualViewport?.removeEventListener('resize', reposition)
      win?.visualViewport?.removeEventListener('scroll', reposition)
      if (activeMenus.get(doc) === close) activeMenus.delete(doc)
      if (dismiss === close) dismiss = null
      if (restoreFocus) { if (focusReturn?.isConnected && focusReturn !== doc.body) focusReturn.focus?.(); else if (trigger.isConnected) trigger.focus() }
    }
    const outside = event => { if (!menu.contains(event.target) && event.target !== trigger) close(false) }
    let prefix = '', lastTyped = 0
    function reposition(change) {
      if (change?.target instanceof win.Node && menu.contains(change.target)) return
      if (!trigger.isConnected) { close(false); return }
      const viewport = win.visualViewport
      const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0
      const width = viewport?.width || win.innerWidth, height = viewport?.height || win.innerHeight
      const rect = trigger.getBoundingClientRect(), bounds = menu.getBoundingClientRect()
      const x = anchored ? rect.right - bounds.width : event.clientX
      const y = anchored ? rect.bottom + 5 : event.clientY
      menu.style.left = Math.max(left + 8, Math.min(x, left + width - bounds.width - 8)) + 'px'
      menu.style.top = Math.max(top + 8, Math.min(y, top + height - bounds.height - 8)) + 'px'
    }
    const enabled = () => [...menu.querySelectorAll('button:not(:disabled)')]
    const keyboard = event => {
      if (event.isComposing) return
      if (event.key.length === 1 && event.key.trim() && !event.metaKey && !event.altKey && !event.ctrlKey) {
        const now = Date.now(), letter = event.key.toLocaleLowerCase()
        prefix = now - lastTyped < 650 && prefix !== letter ? prefix + letter : letter
        lastTyped = now
        const choices = enabled(), next = choices.indexOf(doc.activeElement) + 1
        const match = [...choices.slice(next), ...choices.slice(0, next)].find(choice => choice.textContent.toLocaleLowerCase().startsWith(prefix))
        if (match) { event.preventDefault(); event.stopPropagation(); match.focus() }
        return
      }
      if (event.key === 'Escape' || event.key === 'Tab') { if (event.key === 'Escape') event.preventDefault(); event.stopPropagation(); close(); return }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      event.preventDefault(); event.stopPropagation()
      const choices = enabled(), current = choices.indexOf(doc.activeElement)
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length
      choices[index]?.focus()
    }
    for (const item of actions) {
      const button = doc.createElement('button')
      button.type = 'button'; button.className = 'wv-action-item'; button.setAttribute('role', 'menuitem'); button.disabled = !!item.disabled
      if (item.danger) button.dataset.danger = 'true'
      button.textContent = item.label
      button.addEventListener('click', event => {
        event.preventDefault()
        event.stopPropagation()
        const available = typeof items === 'function' ? items() : items
        const current = available.find(action => action.label === item.label)
        const canRun = trigger.isConnected && !trigger.disabled && current && !current.disabled
        close()
        if (canRun) current.run()
      })
      menu.append(button)
    }
    // Put the menu in an open dialog's top layer when needed, otherwise in the document.
    const root = trigger.closest('dialog[open]') || doc.body
    root.append(menu)
    reposition()
    trigger.setAttribute('aria-expanded', 'true'); trigger.setAttribute('aria-controls', menu.id)
    dismiss = close; activeMenus.set(doc, close)
    doc.addEventListener('pointerdown', outside, true); doc.addEventListener('keydown', keyboard, true)
    doc.addEventListener('scroll', reposition, true)
    win?.addEventListener('resize', reposition)
    win?.visualViewport?.addEventListener('resize', reposition)
    win?.visualViewport?.addEventListener('scroll', reposition)
    if (win.IntersectionObserver) {
      anchorObserver = new win.IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting && dismiss === close) close(false)
      })
      anchorObserver.observe(anchored ? trigger : target)
    }
    enabled()[0]?.focus()
  }
  const context = event => { if (!editable(event)) open(event) }
  const click = event => { if (!event.defaultPrevented && !trigger.disabled) open(event, true) }
  const ctrlClick = event => { if (event.ctrlKey && event.button === 0 && !editable(event)) open(event) }
  const key = event => { if (!editable(event) && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) open(event, true) }
  trigger.addEventListener('click', click)
  target.addEventListener('contextmenu', context); target.addEventListener('click', ctrlClick, true); target.addEventListener('keydown', key)
  return () => { dismiss?.(false); trigger.removeEventListener('click', click); target.removeEventListener('contextmenu', context); target.removeEventListener('click', ctrlClick, true); target.removeEventListener('keydown', key) }
}

export function createActionTrigger(doc) {
  const button = doc.createElement('button'); button.type = 'button'; button.className = 'wv-action-trigger'
  const ns = 'http://www.w3.org/2000/svg', svg = doc.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true')
  for (const x of [5, 12, 19]) { const circle = doc.createElementNS(ns, 'circle'); circle.setAttribute('cx', String(x)); circle.setAttribute('cy', '12'); circle.setAttribute('r', '1.7'); circle.setAttribute('fill', 'currentColor'); svg.append(circle) }
  button.append(svg); return button
}
