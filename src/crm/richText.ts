import { Editor, type JSONContent } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { parseMarkdown, safeHref, type MdBlock, type MdInline } from '../hud/markdown.ts'
import './richText.css'

const inline = (items: MdInline[], marks: NonNullable<JSONContent['marks']> = []): JSONContent[] => items.flatMap(item => {
  if (item.type === 'br') return [{ type: 'hardBreak' }]
  if (item.type === 'strong' || item.type === 'em' || item.type === 'link' || item.type === 'strike' || item.type === 'highlight') {
    const mark = item.type === 'link' ? { type: 'link', attrs: { href: item.href } } : { type: item.type === 'strong' ? 'bold' : item.type === 'em' ? 'italic' : item.type === 'strike' ? 'strike' : 'bold' }
    return inline(item.children, [...marks, mark])
  }
  if (item.type === 'relative') return inline(item.children, marks)
  const text = item.type === 'wiki' ? item.raw : 'text' in item ? item.text : ''
  return text ? [{ type: 'text', text, ...(item.type === 'code' ? { marks: [...marks, { type: 'code' }] } : marks.length ? { marks } : {}) }] : []
})
const blocks = (items: MdBlock[]): JSONContent[] => items.map(item => {
  if (item.type === 'list') return { type: item.ordered ? 'orderedList' : 'bulletList', attrs: { start: item.start }, content: item.items.map(children => ({ type: 'listItem', content: blocks(children) })) }
  if (item.type === 'blockquote') return { type: 'blockquote', content: blocks(item.children) }
  if (item.type === 'hr') return { type: 'horizontalRule' }
  if (item.type === 'code') return { type: 'codeBlock', content: item.text ? [{ type: 'text', text: item.text }] : [] }
  if (item.type === 'table') return { type: 'paragraph', content: item.rows.flatMap((row, index) => [...(index ? [{ type: 'hardBreak' }] : []), ...inline(row.flatMap((cell, index) => [...(index ? [{ type: 'text' as const, text: ' | ' }] : []), ...cell]))]) }
  return { type: item.type === 'heading' ? 'heading' : 'paragraph', ...(item.type === 'heading' ? { attrs: { level: item.level } } : {}), content: inline(item.children) }
})
export const crmRichContent = (value: string): JSONContent => ({ type: 'doc', content: value ? blocks(parseMarkdown(value, { obsidian: true })) : [{ type: 'paragraph' }] })

/** Markdown remains readable in exports and compatible with existing CRM comments. */
export function crmRichMarkdown(node: JSONContent): string {
  const children = () => (node.content ?? []).map(crmRichMarkdown).join('')
  if (node.type === 'text') {
    let text = (node.text ?? '').replace(/([\\*_[\]`])/g, '\\$1')
    for (const mark of node.marks ?? []) {
      if (mark.type === 'code') text = '`' + (node.text ?? '').replace(/`/g, '') + '`'
      if (mark.type === 'bold') text = '**' + text + '**'
      if (mark.type === 'italic') text = '*' + text + '*'
      if (mark.type === 'strike') text = '~~' + text + '~~'
      if (mark.type === 'link' && safeHref(String(mark.attrs?.href ?? ''))) text = '[' + text + '](' + String(mark.attrs!.href).replace(/\(/g, '%28').replace(/\)/g, '%29') + ')'
    }
    return text
  }
  if (node.type === 'hardBreak') return '  \n'
  if (node.type === 'horizontalRule') return '\n---\n\n'
  if (node.type === 'codeBlock') return '```\n' + (node.content ?? []).map(item => item.text ?? '').join('') + '\n```\n\n'
  if (node.type === 'bulletList' || node.type === 'orderedList') return (node.content ?? []).map((item, index) => {
    const marker = node.type === 'bulletList' ? '- ' : `${Number(node.attrs?.start ?? 1) + index}. `
    return marker + crmRichMarkdown(item).trimEnd().replace(/\n/g, '\n' + ' '.repeat(marker.length)) + '\n'
  }).join('') + '\n'
  if (node.type === 'blockquote') return children().trimEnd().split('\n').map(line => '> ' + line).join('\n') + '\n\n'
  if (node.type === 'heading') return '#'.repeat(Number(node.attrs?.level ?? 2)) + ' ' + children() + '\n\n'
  return children() + (node.type === 'paragraph' ? '\n\n' : '')
}

export function mountCrmEditor(host: HTMLElement, options: { toolbar?: boolean; value?: string; label: string; disabled?: boolean; onChange?: (value: string) => void; onSubmit?: () => void }) {
  const doc = host.ownerDocument, tools = doc.createElement('div'), body = doc.createElement('div'), linkForm = doc.createElement('div'), url = doc.createElement('input'), feedback = doc.createElement('small')
  host.classList.add('crm-rich-editor'); tools.className = 'crm-rich-tools'; tools.setAttribute('role', 'toolbar'); tools.setAttribute('aria-label', options.label + ' formatting')
  body.className = 'crm-rich-body'; linkForm.className = 'crm-rich-link'; linkForm.hidden = true
  feedback.setAttribute('role', 'status')
  url.type = 'url'; url.placeholder = 'https://…'; url.setAttribute('aria-label', 'Link URL')
  let bookmark = { from: 1, to: 1 }, value = options.value ?? ''
  const openLink = () => { if (!editor.isEditable) return; bookmark = { from: editor.state.selection.from, to: editor.state.selection.to }; url.value = String(editor.getAttributes('link').href ?? ''); linkForm.hidden = false; url.focus() }
  const editor = new Editor({ element: body, extensions: [StarterKit.configure({ link: { openOnClick: false, protocols: ['http', 'https'], isAllowedUri: href => !!safeHref(href) } })], content: crmRichContent(value), editable: !options.disabled,
    editorProps: { attributes: { role: 'textbox', 'aria-label': options.label, 'aria-multiline': 'true', spellcheck: 'true' },
      handleKeyDown: (view, event) => {
        if (event.isComposing || view.composing || !view.editable) return false
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); event.stopPropagation(); openLink(); return true }
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); options.onSubmit?.(); return true }
        return false
      },
      // Paste text/Markdown without importing tracking images or arbitrary HTML.
      handlePaste: (view, event) => { if (!view.editable) return false; const text = event.clipboardData?.getData('text/plain'); if (text === undefined) return false; event.preventDefault(); editor.commands.insertContent(crmRichContent(text).content ?? []); return true },
    },
    onUpdate: () => { value = editor.isEmpty ? '' : crmRichMarkdown(editor.getJSON()).trimEnd(); options.onChange?.(value) },
  })
  const button = (label: string, text: string, run: () => void, parent = tools) => { const button = doc.createElement('button'); button.type = 'button'; button.textContent = text; button.title = label; button.setAttribute('aria-label', label); button.disabled = !!options.disabled; button.addEventListener('mousedown', event => event.preventDefault()); button.addEventListener('click', run); parent.append(button); return button }
  const toggles = [
    [button('Bold (⌘B)', 'B', () => { editor.chain().focus().toggleBold().run() }), 'bold'],
    [button('Italic (⌘I)', 'I', () => { editor.chain().focus().toggleItalic().run() }), 'italic'],
    [button('Bullet list', '• List', () => { editor.chain().focus().toggleBulletList().run() }), 'bulletList'],
    [button('Numbered list', '1. List', () => { editor.chain().focus().toggleOrderedList().run() }), 'orderedList'],
    [button('Quote', '❝', () => { editor.chain().focus().toggleBlockquote().run() }), 'blockquote'],
  ] as const
  button('Insert link (⌘K)', 'Link', openLink)
  button('Undo', '↶', () => { editor.chain().focus().undo().run() })
  linkForm.append(url)
  button('Apply link', 'Apply', () => {
    const href = safeHref(url.value)
    if (!href) { feedback.textContent = 'Enter a complete http:// or https:// link.'; return }
    const chain = editor.chain().focus().setTextSelection(bookmark)
    if (bookmark.from === bookmark.to) chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run()
    else chain.extendMarkRange('link').setLink({ href }).run()
    linkForm.hidden = true; feedback.textContent = ''
  }, linkForm)
  button('Remove link', 'Unlink', () => { editor.chain().focus().setTextSelection(bookmark).extendMarkRange('link').unsetLink().run(); linkForm.hidden = true }, linkForm)
  button('Cancel link', 'Cancel', () => { linkForm.hidden = true; editor.commands.focus() }, linkForm)
  linkForm.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); linkForm.querySelector<HTMLButtonElement>('button')?.click() } if (event.key === 'Escape') { event.stopPropagation(); linkForm.hidden = true; editor.commands.focus() } })
  editor.on('transaction', () => { for (const [button, mark] of toggles) button.setAttribute('aria-pressed', String(editor.isActive(mark))) })
  host.replaceChildren(...(options.toolbar === false ? [] : [tools]), linkForm, body, feedback)
  return { get value() { return value }, focus: () => editor.commands.focus(), setValue(next: string) { if (next !== value) { value = next; editor.commands.setContent(crmRichContent(next), { emitUpdate: false }) } }, setDisabled(disabled: boolean) { editor.setEditable(!disabled); host.querySelectorAll('button').forEach(button => { button.disabled = disabled }) }, destroy() { editor.destroy(); host.replaceChildren() } }
}

export function renderCrmText(host: HTMLElement, value: string) {
  host.classList.add('crm-rich-view')
  const doc = host.ownerDocument
  const render = (node: JSONContent): Node => {
    if (node.type === 'text') {
      let element: Node = doc.createTextNode(node.text ?? '')
      for (const mark of node.marks ?? []) {
        const href = mark.type === 'link' ? safeHref(String(mark.attrs?.href ?? '')) : null
        if (mark.type === 'link' && !href) continue
        const wrapper = doc.createElement(mark.type === 'bold' ? 'strong' : mark.type === 'italic' ? 'em' : mark.type === 'code' ? 'code' : mark.type === 'strike' ? 's' : 'a')
        if (href) { wrapper.setAttribute('href', href); wrapper.setAttribute('target', '_blank'); wrapper.setAttribute('rel', 'noopener noreferrer') }
        wrapper.append(element); element = wrapper
      }
      return element
    }
    const tags: Record<string, string> = { doc: 'div', paragraph: 'p', heading: 'h3', bulletList: 'ul', orderedList: 'ol', listItem: 'li', blockquote: 'blockquote', codeBlock: 'pre', hardBreak: 'br', horizontalRule: 'hr' }
    const element = doc.createElement(tags[node.type ?? ''] ?? 'div')
    for (const child of node.content ?? []) element.append(render(child))
    return element
  }
  host.replaceChildren(render(crmRichContent(value)))
}
