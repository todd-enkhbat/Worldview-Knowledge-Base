// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PaneDivider } from '../../src/workspace/PaneLayout.tsx'

it('coalesces pointer moves per frame and commits the final position before the next paint', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const change = vi.fn()
  const frame = vi.fn<(fn: FrameRequestCallback) => number>().mockReturnValue(12)
  const cancel = vi.fn()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', frame)
  vi.stubGlobal('cancelAnimationFrame', cancel)
  try {
    await act(async () => root.render(<div className="knowledge-workbench">
      <div id="workspace-navigation" />
      <PaneDivider pane="navigation" layout={{ navigation:{side:'left',width:204}, files:{side:'right',width:232} }} change={change} />
    </div>))
    const handle = host.querySelector<HTMLElement>('[role="separator"]')!
    const panel = host.querySelector<HTMLElement>('#workspace-navigation')!
    panel.getBoundingClientRect = () => new DOMRect(0, 0, 204, 400)
    handle.setPointerCapture = vi.fn()
    handle.hasPointerCapture = () => true
    const move = (type: string, clientX: number) => handle.dispatchEvent(Object.assign(
      new MouseEvent(type, { bubbles: true, clientX }), { pointerId: 1, isPrimary: true },
    ))
    move('pointerdown', 204)
    move('pointermove', 221)
    move('pointermove', 247)
    expect(frame).toHaveBeenCalledTimes(1)
    frame.mock.calls[0][0](16)
    expect(handle.getAttribute('aria-valuenow')).toBe('247')
    move('pointermove', 275)
    move('pointerup', 275)
    expect(cancel).toHaveBeenCalledWith(12)
    expect(change).toHaveBeenCalledWith('navigation', { width:275 })
    expect(handle.getAttribute('aria-valuenow')).toBe('275')
    expect(host.querySelector('[data-resizing]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
