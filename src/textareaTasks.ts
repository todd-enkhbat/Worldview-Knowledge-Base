// Plain text fields persist a Unicode box so copying and saving need no schema change.
function editable(target: EventTarget | null): target is HTMLTextAreaElement {
  return target instanceof HTMLTextAreaElement && !target.readOnly && !target.disabled &&
    !target.matches('[data-literal], [rows="1"], [autocomplete="url"]')
}

function toggle(field: HTMLTextAreaElement) {
  const at = field.selectionStart
  if (at !== field.selectionEnd) return false
  const index = [at, at - 1].find(i => /[☐☑]/.test(field.value[i] ?? ''))
  if (index === undefined) return false
  field.setRangeText(field.value[index] === '☐' ? '☑' : '☐', index, index + 1, at === index ? 'start' : 'end')
  field.dispatchEvent(new Event('input', { bubbles: true }))
  return true
}

export function installTextareaTasks(doc: Document) {
  // Run before React's onChange so controlled fields receive the finished value.
  doc.addEventListener('input', event => {
    const field = event.target
    if (!editable(field) || !(event instanceof InputEvent) || event.isComposing ||
        event.inputType !== 'insertText' || !event.data?.endsWith(']')) return
    const end = field.selectionStart
    const marker = /(?:^|\n)[ \t]*\[([ xX]?)\]$/.exec(field.value.slice(0, end))
    if (!marker) return
    const start = end - marker[1].length - 2
    field.setRangeText(marker[1].trim() ? '☑ ' : '☐ ', start, end, 'end')
  }, true)
  doc.addEventListener('click', event => {
    if (event.detail === 1 && !event.shiftKey && editable(event.target)) toggle(event.target)
  })
  doc.addEventListener('keydown', event => {
    if (event.altKey && event.code === 'Space' && !event.isComposing && editable(event.target) && toggle(event.target)) {
      event.preventDefault()
    }
  })
}
