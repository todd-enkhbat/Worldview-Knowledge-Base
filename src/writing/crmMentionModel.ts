export const crmMentionHref = (id: string, company = false) => (company ? '#/people?tab=companies&company=' : '#/people?person=') + encodeURIComponent(id)
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
export function mentionedPeople(content: unknown): Set<string> {
  const ids = new Set<string>(), stack = [content]
  let count = 0
  while (stack.length && count++ < 50000) {
    const node = stack.pop()
    if (!object(node)) continue
    if (object(node.attrs)) {
      if (node.type === 'crmMention' && typeof node.attrs.personId === 'string') ids.add(node.attrs.personId)
      const line = node.attrs.connectedLine
      if (object(line) && line.kind === 'person' && typeof line.target === 'string') ids.add(line.target)
    }
    if (Array.isArray(node.content)) for (const child of node.content) stack.push(child)
  }
  return ids
}
export function mentionQuery(editor: import('@tiptap/core').Editor) {
  const { selection } = editor.state
  if (!selection.empty || !selection.$from.parent.isTextblock || editor.isActive('codeBlock') || editor.isActive('code')) return null
  // Allow a boundary, two @ signs and 80 full Unicode code points.
  const end = selection.$from.parentOffset
  const prefix = selection.$from.parent.textBetween(Math.max(0, end - 163), end, '\n', '\ufffc')
  const match = /(?:^|\s)(@@?)([\p{L}\p{N} .’'-]{0,80})$/u.exec(prefix)
  // A linked @title is already a mention, including when the caret returns to its end.
  if (match && editor.schema.marks.writingMaterialLink && editor.state.doc.rangeHasMark(
    selection.from - match[1].length - match[2].length, selection.from, editor.schema.marks.writingMaterialLink
  )) return null
  return match ? { thinker: match[1] === '@@', query: match[2], from: selection.from - match[2].length - match[1].length, to: selection.from } : null
}
