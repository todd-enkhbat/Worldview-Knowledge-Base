import type { Editor } from '@tiptap/core'
import { writingPassages, writingReferenceStructure } from './concepts.ts'

/** Follow a backlink only while the saved passage or literal wording still matches. */
export function selectWritingPassage(editor: Editor, params: URLSearchParams): 'selected' | 'changed' | 'none' {
  const passageId = params.get('passage'), term = params.get('term'), atom = params.get('atom')
  const connected = params.get('connected')
  if (connected) {
    if (editor.isDestroyed) return 'changed'
    const match = writingReferenceStructure(editor.getJSON()).connected.find(({ line }) => line.id === connected)
    if (!match) return 'changed'
    editor.chain().setTextSelection({ from: match.from, to: match.to }).scrollIntoView().run()
    return 'selected'
  }
  if (!passageId && !term && atom === null) return 'none'
  if (editor.isDestroyed) return 'changed'
  const { doc } = editor.state
  if (atom !== null) {
    let pos = Number(atom)
    const mention = params.get('mention')
    const company=params.get('company'), person=params.get('person')
    const matchesTarget=(type:string,attrs:Record<string,unknown>)=>company ? type==='crmCompanyMention' && attrs.companyId===company : person ? type==='crmMention' && attrs.personId===person : type==='writingTopicLink' && attrs.topicId===params.get('topic')
    if (mention) {
      const matches: number[] = []
      doc.descendants((node, at) => {
        if (node.attrs.mentionId === mention && matchesTarget(node.type.name,node.attrs)) matches.push(at)
      })
      if (matches.length === 1) pos = matches[0]
      else if (!matches.includes(pos)) return 'changed'
    }
    const node = Number.isSafeInteger(pos) && pos >= 0 && pos < doc.content.size ? doc.nodeAt(pos) : null
    if (!node || !matchesTarget(node.type.name,node.attrs)) return 'changed'
    editor.chain().setNodeSelection(pos).scrollIntoView().run()
    return 'selected'
  }
  const from = Number(params.get('from'))
  const range = passageId
    ? writingPassages(editor.getJSON()).find(link => link.id === passageId && link.part === Number(params.get('part') ?? 0))
    : term && Number.isSafeInteger(from) && from >= 1 && from + term.length <= doc.content.size && doc.textBetween(from, from + term.length) === term ? { from, to: from + term.length } : null
  if (!range) return 'changed'
  editor.chain().setTextSelection({ from: range.from, to: range.to }).scrollIntoView().run()
  return 'selected'
}
