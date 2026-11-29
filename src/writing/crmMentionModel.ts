import type { WritingNode } from './types.ts'
export const crmMentionHref = (id: string) => '#/people?person=' + encodeURIComponent(id)
export function mentionedPeople(content: WritingNode): Set<string> {
  const ids = new Set<string>(), stack = [content]
  let count = 0
  while (stack.length && count++ < 50000) {
    const node = stack.pop()!
    if (node.type === 'crmMention' && typeof node.attrs?.personId === 'string') ids.add(node.attrs.personId)
    stack.push(...(node.content ?? []))
  }
  return ids
}
export function mentionQuery(editor: import('@tiptap/core').Editor) {
  const { selection } = editor.state
  if (!selection.empty || !selection.$from.parent.isTextblock || editor.isActive('codeBlock') || editor.isActive('code')) return null
  const prefix = selection.$from.parent.textBetween(0, selection.$from.parentOffset, '\n', '\ufffc')
  const match = /(?:^|\s)@([\p{L}\p{N} .’'-]{0,80})$/u.exec(prefix)
  return match ? { query: match[1], from: selection.from - match[1].length - 1, to: selection.from } : null
}
