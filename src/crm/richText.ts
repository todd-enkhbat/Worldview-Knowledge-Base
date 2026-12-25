import { Editor, Extension, type JSONContent } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import { parseMarkdown, libraryHref, safeHref, type MdBlock, type MdInline } from '../hud/markdown.ts'
import { taskListExtensions } from '../taskList.ts'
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
function listBlocks(item: Extract<MdBlock, { type: 'list' }>): JSONContent[] {
  const lists: JSONContent[] = []
  for (const children of item.items) {
    const content = blocks(children)
    const first = content[0]?.type === 'paragraph' && content[0].content?.[0]
    const marker = !item.ordered && first && !first.marks?.length && first.text?.match(/^\[([ xX])\](?: |$)/)
    const type = marker ? 'taskList' : item.ordered ? 'orderedList' : 'bulletList'
    if (lists.at(-1)?.type !== type) lists.push({ type, attrs: item.ordered ? { start: item.start } : {}, content: [] })
    if (marker && first) {
      first.text = first.text!.slice(marker[0].length)
      if (!first.text) content[0].content!.shift()
      lists.at(-1)!.content!.push({ type: 'taskItem', attrs: { checked: marker[1] !== ' ' }, content })
    } else lists.at(-1)!.content!.push({ type: 'listItem', content })
  }
  return lists
}

const blocks = (items: MdBlock[]): JSONContent[] => items.flatMap<JSONContent>(item => {
  if (item.type === 'list') return listBlocks(item)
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
      if (mark.type === 'link' && (libraryHref(String(mark.attrs?.href)) || safeHref(String(mark.attrs?.href ?? '')))) text = '[' + text + '](' + String(mark.attrs!.href).replace(/\(/g, '%28').replace(/\)/g, '%29') + ')'
    }
    return text
  }
  if (node.type === 'hardBreak') return '  \n'
  if (node.type === 'horizontalRule') return '\n---\n\n'
  if (node.type === 'codeBlock') return '```\n' + (node.content ?? []).map(item => item.text ?? '').join('') + '\n```\n\n'
  if (node.type === 'taskList' || node.type === 'bulletList' || node.type === 'orderedList') return (node.content ?? []).map((item, index) => {
    const marker = node.type === 'taskList' ? '- [' + (item.attrs?.checked ? 'x' : ' ') + '] ' : node.type === 'bulletList' ? '- ' : `${Number(node.attrs?.start ?? 1) + index}. `
    return marker + crmRichMarkdown(item).trimEnd().replace(/\n/g, '\n' + ' '.repeat(node.type === 'taskList' ? 2 : marker.length)) + '\n'
  }).join('') + '\n'
  if (node.type === 'blockquote') return children().trimEnd().split('\n').map(line => '> ' + line).join('\n') + '\n\n'
  if (node.type === 'heading') return '#'.repeat(Number(node.attrs?.level ?? 2)) + ' ' + children() + '\n\n'
  return children() + (node.type === 'paragraph' ? '\n\n' : '')
}

const mentionPreview = new PluginKey<DecorationSet>('crmMentionPreview')
const MentionPreview = Extension.create({
  name: 'crmMentionPreview',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: mentionPreview,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, previous) => tr.getMeta(mentionPreview) ?? (tr.docChanged ? DecorationSet.empty : previous),
      },
      props: { decorations: state => mentionPreview.getState(state) },
    })]
  },
})

type CrmMentionSearch = (query: string) => Promise<{ label: string; href: string; kind: string }[]>

export async function resolveCrmNoteMentions(value: string, search: CrmMentionSearch) {
  const content = crmRichContent(value)
  let changed = false
  for (const paragraph of (content.content ?? []).slice(0, 12)) {
    if (paragraph.type !== 'paragraph' || paragraph.content?.length !== 1) continue
    const node = paragraph.content[0]
    if (!node.text || node.marks?.some(mark => mark.type === 'link' || mark.type === 'code')) continue
    const text = node.text.trim()
    const explicit = text.startsWith('@')
    const query = text.slice(explicit ? 1 : 0)
    if (query.length < 2 || query.length > 100) continue
    const names = explicit ? [...new Set([query, query.split(/[,;:]/, 1)[0].trim(), query.replace(/\s+\S+$/, '')])] : [query]
    for (const name of names) {
      if (name.length < 2) continue
      const matches = (await (explicit ? search(name) : search(name).catch(() => []))).filter(result =>
        result.label.toLowerCase() === name.toLowerCase() && safeHref(result.href))
      if (matches.length > 1) break
      if (!matches.length) continue
      const end = name.length + Number(explicit)
      paragraph.content = [
        { ...node, text: text.slice(0, end), marks: [...(node.marks ?? []), { type: 'link', attrs: { href: matches[0].href } }] },
        ...(end < text.length ? [{ ...node, text: text.slice(end) }] : []),
      ]
      changed = true
      break
    }
  }
  return changed ? crmRichMarkdown(content).trimEnd() : value
}

export function mountCrmEditor(host: HTMLElement, options: { libraryMentions?: boolean; searchMentions?: (query: string, signal?: AbortSignal) => Promise<{ label: string; href: string; kind: string }[]>; toolbar?: boolean; value?: string; label: string; disabled?: boolean; onChange?: (value: string) => void; onSubmit?: () => void }) {
  const doc = host.ownerDocument, tools = doc.createElement('div'), body = doc.createElement('div'), linkForm = doc.createElement('div'), url = doc.createElement('input'), feedback = doc.createElement('small')
  host.classList.add('crm-rich-editor'); tools.className = 'crm-rich-tools'; tools.setAttribute('role', 'toolbar'); tools.setAttribute('aria-label', options.label + ' formatting')
  body.className = 'crm-rich-body'; linkForm.className = 'crm-rich-link'; linkForm.hidden = true
  feedback.setAttribute('role', 'status')
  url.type = 'url'; url.placeholder = 'https://…'; url.setAttribute('aria-label', 'Link URL')
  let bookmark = { from: 1, to: 1 }, value = options.value ?? ''
  const menu = doc.createElement('div')
  menu.className = 'crm-mention-options'
  menu.setAttribute('role', 'listbox')
  menu.setAttribute('aria-label', options.libraryMentions ? 'Library files' : 'CRM mentions')
  let generation = 0, active = 0, timer: ReturnType<typeof setTimeout> | undefined
  let pendingSearch: AbortController | undefined
  let matches: { label: string; href: string; kind: string }[] = []
  let currentRange: ReturnType<typeof trigger> = null
  const closeMentions = () => {
    currentRange = null
    generation++; clearTimeout(timer); pendingSearch?.abort(); matches = []; menu.replaceChildren(); menu.hidden = true
    if (!editor.isDestroyed && mentionPreview.getState(editor.state)?.find().length) {
      editor.view.dispatch(editor.state.tr.setMeta(mentionPreview, DecorationSet.empty))
    }
  }
  function positionMentions() {
    if (options.libraryMentions) return
    const bounds = host.getBoundingClientRect()
    let caret
    try { caret = editor.view.coordsAtPos(editor.state.selection.from) } catch { return }
    const available = (doc.defaultView?.innerHeight ?? bounds.bottom) - caret.bottom
    menu.style.left = Math.max(8, Math.min(caret.left - bounds.left, bounds.width - menu.offsetWidth - 8)) + 'px'
    menu.style.top = (available < menu.offsetHeight + 8
      ? Math.max(0, caret.top - bounds.top - menu.offsetHeight - 5)
      : caret.bottom - bounds.top + 5) + 'px'
  }
  function trigger() {
    const { empty, $from } = editor.state.selection
    if (!empty || !editor.isEditable || editor.isActive('codeBlock')) return null
    const before = $from.parent.textBetween(0, $from.parentOffset, '', '\ufffc')
    const match = /(?:^|\s)@([^@\n]{0,100})$/.exec(before)
    if (!match) return null
    const from = $from.pos - match[1].length - 1
    if (editor.state.doc.rangeHasMark(from, from + 1, editor.schema.marks.link)) return null
    return { query: match[1], from, to: $from.pos }
  }
  function choose(index: number) {
    const range = trigger(), item = matches[index]
    if (!range || !item) return
    closeMentions()
    editor.chain().focus().insertContentAt({ from: range.from, to: range.to }, [
      { type: 'text', text: '@' + item.label, marks: [{ type: 'link', attrs: { href: item.href } }] },
      { type: 'text', text: ' ' },
    ]).run()
  }
  function showMatches(rows: typeof matches, range: NonNullable<typeof currentRange>, query: string) {
    const highlighted = matches[active]?.href
    matches = rows
    active = Math.max(0, rows.findIndex(row => row.href === highlighted))
    menu.replaceChildren(...rows.map((row, index) => {
      const option = doc.createElement('button')
      option.type = 'button'; option.setAttribute('role', 'option')
      option.setAttribute('aria-selected', String(index === active))
      option.textContent = row.label + ' · ' + row.kind
      option.onmousedown = event => event.preventDefault()
      option.onclick = () => { if (matches[index] === row) choose(index) }
      return option
    }))
    if (rows.length) {
      const hint = doc.createElement('small')
      hint.textContent = 'Enter or Tab to link'
      menu.append(hint)
      if (rows.some(row => row.label.toLowerCase() === query.toLowerCase())) {
        const decoration = Decoration.inline(range.from, range.to, { class: 'crm-mention-match' })
        editor.view.dispatch(editor.state.tr.setMeta(mentionPreview, DecorationSet.create(editor.state.doc, [decoration])))
      }
    } else menu.textContent = options.libraryMentions ? 'No matching files.' : 'No saved people or companies match.'
    positionMentions()
  }
  function refreshMentions() {
    const range = trigger(), search = options.searchMentions
    // TipTap emits both selectionUpdate and update for the same keystroke.
    if (!range || !search) { if (currentRange) closeMentions(); return }
    if (range.from === currentRange?.from && range.to === currentRange.to && range.query === currentRange.query) return
    const query = range.query.trim()
    // Only reuse visible matches while narrowing this mention. Never cache across editors or workspaces.
    const immediate = currentRange?.from === range.from && query && query.startsWith(currentRange.query.trim())
      ? matches.filter(row => row.label.toLowerCase().includes(query.toLowerCase())) : []
    closeMentions()
    currentRange = range
    const version = generation
    menu.hidden = false
    if (immediate.length) showMatches(immediate, range, query)
    else {
      menu.textContent = options.libraryMentions ? 'Searching Library…' : query ? 'Searching CRM…' : 'Type a person or company name…'
      positionMentions()
    }
    if (!query && !options.libraryMentions) return
    const controller = new AbortController()
    pendingSearch = controller
    timer = setTimeout(async () => {
      try {
        let rows = await search(query, controller.signal)
        if (version !== generation) return
        const shorterName = query.replace(/\s+\S+$/, '')
        if (!rows.length && shorterName !== query && /\s/.test(shorterName)) {
          rows = await search(shorterName, controller.signal)
          if (version !== generation) return
        }
        // Keep the button under the pointer if the lookup confirms the visible options.
        if (immediate.length && rows.length === immediate.length && rows.every((row, i) =>
          row.href === immediate[i].href && row.label === immediate[i].label && row.kind === immediate[i].kind)) return
        showMatches(rows, range, query)
      } catch {
        if (version === generation) { matches = []; menu.textContent = options.libraryMentions ? 'Library search unavailable' : 'CRM search unavailable'; positionMentions() }
      }
    }, 65)
  }
  const openLink = () => { if (!editor.isEditable) return; bookmark = { from: editor.state.selection.from, to: editor.state.selection.to }; url.value = String(editor.getAttributes('link').href ?? ''); linkForm.hidden = false; url.focus() }
  const editor = new Editor({ element: body, extensions: [MentionPreview, ...taskListExtensions, StarterKit.configure({ link: { openOnClick: false, protocols: ['http', 'https'], isAllowedUri: href => !!(libraryHref(href) || safeHref(href)) } })], content: crmRichContent(value), editable: !options.disabled,
    editorProps: { attributes: { role: 'textbox', 'aria-label': options.label, 'aria-multiline': 'true', spellcheck: 'true' },
      handleKeyDown: (view, event) => {
        if (event.isComposing || view.composing || !view.editable) return false
        if (!menu.hidden && event.key === 'Escape') { closeMentions(); return true }
        if (matches.length && !event.metaKey && !event.ctrlKey) {
          if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) { choose(active); return true }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            active = (active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length
            Array.from(menu.querySelectorAll('[role=option]')).forEach((option, index) => option.setAttribute('aria-selected', String(index === active)))
            menu.children[active]?.scrollIntoView?.({ block: 'nearest' })
            return true
          }
        }
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); event.stopPropagation(); openLink(); return true }
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); options.onSubmit?.(); return true }
        return false
      },
      // Paste text/Markdown without importing tracking images or arbitrary HTML.
      handlePaste: (view, event) => {
        if (!view.editable) return false
        const text = event.clipboardData?.getData('text/plain')
        if (text === undefined) return false
        event.preventDefault()
        // A pasted name fragment must stay in the paragraph containing the @.
        if (trigger() && !/[\r\n]/.test(text)) view.dispatch(view.state.tr.insertText(text))
        else editor.commands.insertContent(crmRichContent(text).content ?? [])
        return true
      },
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
  host.replaceChildren(...(options.toolbar === false ? [] : [tools]), linkForm, body, menu, feedback)
  closeMentions()
  editor.on('selectionUpdate', refreshMentions).on('update', refreshMentions).on('blur', closeMentions).on('destroy', closeMentions)
  return { editor, openLink, get value() { return value }, focus: () => editor.commands.focus(options.libraryMentions ? 'end' : undefined), setValue(next: string) { if (next !== value) { value = next; editor.commands.setContent(crmRichContent(next), { emitUpdate: false }) } }, setDisabled(disabled: boolean) { editor.setEditable(!disabled); host.querySelectorAll('button').forEach(button => { button.disabled = disabled }) }, destroy() { editor.destroy(); host.replaceChildren() } }
}

export function renderCrmText(host: HTMLElement, value: string) {
  host.classList.add('crm-rich-view')
  const doc = host.ownerDocument
  const render = (node: JSONContent): Node => {
    if (node.type === 'text') {
      let element: Node = doc.createTextNode(node.text ?? '')
      for (const mark of node.marks ?? []) {
        const internal = mark.type === 'link' && libraryHref(String(mark.attrs?.href ?? ''))
        const href = mark.type === 'link' ? internal || safeHref(String(mark.attrs?.href ?? '')) : null
        if (mark.type === 'link' && !href) continue
        const wrapper = doc.createElement(mark.type === 'bold' ? 'strong' : mark.type === 'italic' ? 'em' : mark.type === 'code' ? 'code' : mark.type === 'strike' ? 's' : 'a')
        if (href) { wrapper.setAttribute('href', href); if (!internal) wrapper.setAttribute('target', '_blank'); wrapper.setAttribute('rel', 'noopener noreferrer') }
        wrapper.append(element); element = wrapper
      }
      return element
    }
    const tags: Record<string, string> = { doc: 'div', paragraph: 'p', heading: 'h3', taskList: 'ul', taskItem: 'li', bulletList: 'ul', orderedList: 'ol', listItem: 'li', blockquote: 'blockquote', codeBlock: 'pre', hardBreak: 'br', horizontalRule: 'hr' }
    const element = doc.createElement(tags[node.type ?? ''] ?? 'div')
    if (node.type === 'taskList') element.dataset.type = 'taskList'
    if (node.type === 'taskItem') {
      const box = doc.createElement('input')
      box.type = 'checkbox'
      box.disabled = true
      box.checked = !!node.attrs?.checked
      box.setAttribute('aria-label', 'Task completed')
      element.append(box)
    }
    const container = node.type === 'taskItem' ? doc.createElement('div') : element
    if (container !== element) element.append(container)
    for (const child of node.content ?? []) container.append(render(child))
    return element
  }
  host.replaceChildren(render(crmRichContent(value)))
}
