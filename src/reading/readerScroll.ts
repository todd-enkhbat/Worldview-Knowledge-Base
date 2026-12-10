/** Scroll only the reading pane; scrollIntoView can move the app shell offscreen. */
export function scrollWithinReader(container: HTMLElement | null, target: Element | null | undefined, behavior: ScrollBehavior = 'instant'): void {
  if (!container || !target || !container.contains(target)) return
  const pane = container.getBoundingClientRect(), item = target.getBoundingClientRect()
  const top = Math.max(0, container.scrollTop + item.top - pane.top - Math.max(16, (container.clientHeight - item.height) / 2))
  container.scrollTo?.({ top, behavior })
}
