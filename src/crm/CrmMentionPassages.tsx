import '../writing/mentionOptions.css'
import { useMemo } from 'react'
import { usePersonalLibrary } from '../reading/personalLibrary.ts'
import { useBookshelf } from '../bookshelf/store.ts'
import { writingReferenceStructure } from '../writing/concepts.ts'

export function CrmMentionPassages({ id, kind }: { id: string; kind: 'person' | 'company' }) {
  const { writings } = usePersonalLibrary()
  const books = useBookshelf(state => state.books)
  const passages = useMemo(() => writings.flatMap(doc => {
    const { atoms, blocks, connected } = writingReferenceStructure(doc.content)
    const book = books.find(item => item.id === doc.bookEditionId)
    if (book?.archivedAt) return []
    const mentions = atoms.filter(({ node }) => kind === 'company' ? node.type === 'crmCompanyMention' && node.attrs?.companyId === id : node.type === 'crmMention' && node.attrs?.personId === id)
    const source = book ? '#/bookshelf?book=' + encodeURIComponent(book.id) + '&note=' : '#/write?doc='
    const title = [book?.title, doc.chapter || doc.title].filter(Boolean).join(' · ')
    const linked = connected.filter(({ line }) => line.kind === kind && line.target === id).map(({ line, text }) => ({
      href: source + encodeURIComponent(doc.id) + '&connected=' + encodeURIComponent(line.id),
      title, before: '', name: '', after: text.length > 220 ? text.slice(0, 220) + '…' : text,
    }))
    return [...linked, ...mentions.map(({ node, at }) => {
      const block = blocks.find(item => item.start <= at && item.end > at)
      let position = block?.start ?? at
      let before = '', after = ''
      for (const child of block?.children ?? []) {
        const label = String(child.attrs?.label ?? '')
        const prefix = child.type === 'crmCompanyMention' || child.type === 'crmMention' ? '@' : ''
        const text = child.text ?? (label ? prefix + label : ' ')
        if (position < at) before += text
        if (position > at) after += text
        position += child.text?.length ?? 1
      }
      const params = new URLSearchParams({ atom: String(at), [kind]: id })
      if (node.attrs?.mentionId) params.set('mention', String(node.attrs.mentionId))
      return {
        href: source + encodeURIComponent(doc.id) + '&' + params,
        title,
        before: before.length > 90 ? '…' + before.slice(-90) : before,
        after: after.length > 130 ? after.slice(0, 130) + '…' : after,
        name: String(node.attrs?.label),
      }
    })]
  }), [writings, books, id, kind])

  return <section aria-label={kind === 'company' ? 'Company mentions' : 'Person mentions'}>
    <h3>Mentioned passages</h3>
    {passages.length ? passages.map(passage =>
      <a className="mention-passage" href={passage.href} key={passage.href}>
        <small>{passage.title}</small>
        <span>{passage.before}{passage.name && <strong>@{passage.name}</strong>}{passage.after}</span>
      </a>
    ) : <p>No saved notes mention this {kind} yet.</p>}
  </section>
}
