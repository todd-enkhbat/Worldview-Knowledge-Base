import { Node } from '@tiptap/core'
import { crmMentionHref } from './crmMentionModel.ts'
export const CrmMention = Node.create({
  name: 'crmMention', group: 'inline', inline: true, atom: true, selectable: true,
  addAttributes() { return { personId: { default: '' }, label: { default: '' } } },
  // Mentions can only be inserted by selecting a CRM result or retained JSON.
  parseHTML() { return [{ tag: 'a[data-crm-person]', getAttrs: element => { const personId = element.getAttribute('data-crm-person') ?? '', label = (element.textContent ?? '').replace(/^@/, '').trim(); return personId && personId.length <= 1000 && ![...personId].some(char => char.charCodeAt(0) < 32) && label && label.length <= 300 ? { personId, label } : false } }] },
  renderHTML({ node }) { return ['a', { href: crmMentionHref(String(node.attrs.personId)), class: 'writing-crm-mention', 'data-crm-person': node.attrs.personId, title: 'Open CRM contact', contenteditable: 'false' }, '@' + node.attrs.label] },
  renderText({ node }) { return '@' + node.attrs.label },
})
