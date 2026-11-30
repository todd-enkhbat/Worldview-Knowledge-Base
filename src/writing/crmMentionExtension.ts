import { Node } from '@tiptap/core'
import { crmMentionHref } from './crmMentionModel.ts'
function mentionNode(company: boolean) {
  const field = company ? "companyId" : "personId", attribute = company ? "data-crm-company" : "data-crm-person"
  return Node.create({
  name: company ? 'crmCompanyMention' : 'crmMention', group: 'inline', inline: true, atom: true, selectable: true,
  addAttributes() { return { ...(company ? {mentionId:{default:null}} : {}), [field]: { default: '' }, label: { default: '' } } },
  // Mentions can only be inserted by selecting a CRM result or retained JSON.
  parseHTML() { return [{ tag: 'a['+attribute+']', getAttrs: element => { const personId = element.getAttribute(attribute) ?? '', label = (element.textContent ?? '').replace(/^@/, '').trim(); return personId && personId.length <= 1000 && ![...personId].some(char => char.charCodeAt(0) < 32) && label && label.length <= 300 ? { [field]:personId, label } : false } }] },
  renderHTML({ node }) { return ['a', { href: crmMentionHref(String(node.attrs[field]),company), class: company ? 'writing-company-mention' : 'writing-crm-mention', [attribute]: node.attrs[field], tabindex:'0', title: company ? 'Company mention options' : 'Open CRM contact', contenteditable: 'false' }, '@' + node.attrs.label] },
  renderText({ node }) { return '@' + node.attrs.label },
})
}
export const CrmMention = mentionNode(false)
export const CrmCompanyMention = mentionNode(true)
