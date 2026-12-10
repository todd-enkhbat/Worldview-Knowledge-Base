import { topicHref } from '../reading/topics.ts'
import { crmMentionHref } from './crmMentionModel.ts'

export type ConnectedLine = {
  id: string
  target: string
  kind: 'topic' | 'person' | 'company'
  label: string
}

export function connectedLineHref(line: ConnectedLine) {
  return line.kind === 'topic' ? topicHref(line.target) : crmMentionHref(line.target, line.kind === 'company')
}

