import { Extension, InputRule } from '@tiptap/core'
import { conceptMark, conceptMentions, type ConceptTerm } from './concepts.ts'
import type { Node as DocNode, ResolvedPos } from '@tiptap/pm/model'
import { Plugin, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { connectedLineHref, type ConnectedLine } from './connectedLineModel.ts'

function lineBounds($cursor: ResolvedPos) {
  let from = $cursor.start(), to = $cursor.end()
  $cursor.parent.forEach((child, offset) => {
    if (child.type.name !== 'hardBreak') return
    const at = $cursor.start() + offset
    if (at < $cursor.pos) from = at + child.nodeSize
    else to = Math.min(to, at)
  })
  return { from, to }
}

function precedingTarget(tr: Transaction, before: number, terms: ConceptTerm[]) {
  const recognize = conceptMentions(terms)
  const labels = new Map(terms.map(term => [term.id, term.label]))
  let target: Omit<ConnectedLine, 'id'> | undefined
  tr.doc.nodesBetween(0, before, (node, pos) => {
    if (node.type.spec.code) return false
    const attrs = node.attrs
    if (node.type.name === 'writingTopicLink') target = { kind: 'topic', target: attrs.topicId, label: attrs.label }
    if (node.type.name === 'crmMention') target = { kind: 'person', target: attrs.personId, label: attrs.label }
    if (node.type.name === 'crmCompanyMention') target = { kind: 'company', target: attrs.companyId, label: attrs.label }
    if (!node.isText) return
    const text = (node.text ?? '').slice(0, before - pos)
    const explicit = node.marks.find(mark => mark.type.name === conceptMark)
    const match = explicit || node.marks.some(mark => ['code', 'link'].includes(mark.type.name)) ? null : recognize(text).at(-1)
    const id = explicit?.attrs.topicId ?? match?.id
    const label = labels.get(id) ?? text.trim().slice(0, 300)
    if (id && label) target = { kind: 'topic', target: id, label }
  })
  return target
}

function connectLine(tr: Transaction, at: number, terms: ConceptTerm[], typedEnd?: number) {
  const $cursor = tr.doc.resolve(at)
  const { parent } = $cursor
  if (parent.type.name !== 'paragraph' || parent.attrs.connectedLine) return false
  const { from, to } = lineBounds($cursor)
  const text = tr.doc.textBetween(from, to, '', '\ufffc')
  const prefix = /^--(?:[ \t]+|$)/.exec(text)?.[0] ?? ''
  if (typedEnd !== undefined && (at !== from || !prefix || typedEnd > from + prefix.length)) return false
  const target = precedingTarget(tr, from === $cursor.start() ? $cursor.before() : from, terms)
  if (!target) return false

  // Promote a soft-wrapped line into its own paragraph, keeping adjacent text
  // and inline formatting intact in their original order.
  if (to < $cursor.end()) tr.delete(to, to + 1).split(to)
  if (prefix) tr.delete(from, from + prefix.length)
  let block = $cursor.before()
  if (from > $cursor.start()) {
    tr.delete(from - 1, from).split(from - 1)
    block = from
  }
  tr.setNodeMarkup(block, undefined, {
    ...parent.attrs,
    connectedLine: { ...target, id: crypto.randomUUID() },
  })
  return true
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    writingConnectedLine: { connectWritingLine: () => ReturnType }
  }
}

export function connectedLinesExtension(terms: () => ConceptTerm[]) {
  return Extension.create({
    name: 'writingConnectedLine',
    addGlobalAttributes() {
      return [{
        types: ['paragraph'],
        attributes: {
          connectedLine: {
            default: null, keepOnSplit: false, parseHTML: () => null,
            renderHTML: attrs => attrs.connectedLine ? {
              'data-connected-line': '',
              'data-connected-label': attrs.connectedLine.label,
              title: 'Connected to ' + attrs.connectedLine.label,
            } : {},
          },
        },
      }]
    },
    addProseMirrorPlugins() {
      let previous: DocNode | undefined, decorations = DecorationSet.empty
      return [new Plugin({ props: {
        decorations(state) {
          if (state.doc === previous) return decorations
          const targets: Decoration[] = []
          state.doc.descendants((node, pos) => {
            const line: ConnectedLine | null = node.attrs.connectedLine
            if (!line) return
            targets.push(Decoration.widget(pos + 1, () => {
              const link = document.createElement('a')
              link.className = 'writing-connected-target'
              link.href = connectedLineHref(line)
              link.textContent = '↳ ' + line.label
              link.setAttribute('aria-label', 'Open ' + line.label)
              return link
            }, { key: line.id, side: -1, stopEvent: () => true }))
          })
          previous = state.doc
          decorations = DecorationSet.create(state.doc, targets)
          return decorations
        },
      } })]
    },
    addCommands() {
      return {
        connectWritingLine: () => ({ tr, dispatch }) => {
          if (!dispatch || !this.editor.isEditable) return false
          return connectLine(tr, tr.selection.from, terms())
        },
      }
    },
    addKeyboardShortcuts() {
      return { 'Mod-Shift-Enter': () => this.editor.commands.connectWritingLine() }
    },
    addInputRules() {
      return [new InputRule({
        find: /-- $/,
        handler: ({ state, range }) => {
          if (!connectLine(state.tr, range.from, terms(), range.to)) return null
        },
      })]
    },
  })
}
