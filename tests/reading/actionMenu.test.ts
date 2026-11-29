// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { bindActionMenu, createActionTrigger } from '../../extensions/worldview-reader/action-menu.js'
let dispose: (() => void) | undefined
afterEach(() => { dispose?.(); document.body.replaceChildren() })
function setup() {
  const target = document.createElement('article'), trigger = createActionTrigger(document), remove = vi.fn(), edit = vi.fn()
  target.textContent = 'Core Automation'; target.append(trigger); document.body.append(target)
  dispose = bindActionMenu({ target, trigger, label: 'Company actions', items: [{ label: 'Edit', run: edit }, { label: 'Delete company', danger: true, run: remove }] })
  return { target, trigger, remove, edit }
}
it('opens on two-finger/right-click and only deletes after selecting the menu item', () => {
  const f = setup(); f.target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 50 }))
  expect(document.querySelector('[role="menu"]')).not.toBeNull(); expect(f.remove).not.toHaveBeenCalled()
  ;(document.querySelectorAll('[role="menuitem"]')[1] as HTMLButtonElement).click()
  expect(f.remove).toHaveBeenCalledTimes(1); expect(document.querySelector('[role="menu"]')).toBeNull()
})
it('supports a safe overflow button and Escape restores focus without changes', () => {
  const f = setup(); f.trigger.focus(); f.trigger.click()
  expect(f.remove).not.toHaveBeenCalled(); expect(f.trigger.getAttribute('aria-expanded')).toBe('true')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  expect(document.activeElement).toBe(f.trigger); expect(f.remove).not.toHaveBeenCalled(); expect(document.querySelector('[role="menu"]')).toBeNull()
})
it('supports keyboard navigation, outside dismissal, and preserves text field context menus', () => {
  const f = setup(); f.target.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }))
  expect(document.activeElement?.textContent).toBe('Edit')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
  expect(document.activeElement?.textContent).toBe('Delete company')
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  expect(document.querySelector('[role="menu"]')).toBeNull(); expect(f.remove).not.toHaveBeenCalled()
  const input = document.createElement('input'); f.target.append(input)
  const context = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); input.dispatchEvent(context)
  expect(context.defaultPrevented).toBe(false)
})
it('keeps a single menu open and removes menus when their row is removed', () => {
  const f = setup(); f.trigger.click(); f.trigger.click()
  expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1)
  dispose?.(); expect(document.querySelector('[role="menu"]')).toBeNull()
})

it('keeps an anchored menu open through resize and lets the keyboard select by name', () => {
  const { trigger, remove } = setup()
  trigger.focus()
  trigger.click()
  window.dispatchEvent(new Event('resize'))
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', isComposing: true, bubbles: true }))
  expect(document.activeElement?.textContent).toBe('Edit')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }))
  expect(document.activeElement?.textContent).toBe('Delete company')
  expect(remove).not.toHaveBeenCalled()
})

it('checks live permissions when an action is invoked from an already open menu', () => {
  const target = document.createElement('article'), trigger = createActionTrigger(document), remove = vi.fn()
  target.append(trigger)
  document.body.append(target)
  let writable = true
  dispose = bindActionMenu({ target, trigger, items: () => [{ label: 'Delete', disabled: !writable, run: remove }] })
  trigger.click()
  writable = false
  document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click()
  expect(remove).not.toHaveBeenCalled()
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})
