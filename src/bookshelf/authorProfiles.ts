import { resolveThinker } from '../reading/thinkerIdentity.ts'
import type { ReadingTopic } from '../reading/types.ts'

export const authorProfileKey = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '')
  .toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

export function authorProfile(name: string, topics: readonly ReadingTopic[]): ReadingTopic | undefined {
  return resolveThinker(name, topics)
}
