import { useMemo } from 'react'
import { useCrmQuery } from '../crm/client.ts'
import type { MentionPerson } from '../writing/crmMentionSearch.ts'
import type { ReadingTopic } from '../reading/types.ts'
import type { ShelfBook } from '../bookshelf/types.ts'
import { peopleIndex } from './identity.ts'

const empty = { rows: [] as MentionPerson[] }
export function useIdentities(topics: ReadingTopic[], books: ShelfBook[], enabled = true, withTags = false) {
  const crm = useCrmQuery(enabled ? (withTags?'mention-people?profiles=1':'mention-people') : null, empty)
  const index = useMemo(() => peopleIndex(topics, books, crm.data.rows), [topics, books, crm.data.rows])
  return { index, crm }
}
