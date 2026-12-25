import { createThinkerResolver } from '../reading/thinkerIdentity.ts'
import type { ReadingTopic } from '../reading/types.ts'

export const authorProfileKey = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '')
  .toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

// React subscribers share immutable topic snapshots. A new revision gets a fresh index.
const resolvers = new WeakMap<readonly ReadingTopic[], ReturnType<typeof createThinkerResolver>>()
export function authorProfile(name: string, topics: readonly ReadingTopic[]): ReadingTopic | undefined {
  let resolve = resolvers.get(topics)
  if (!resolve) {
    resolve = createThinkerResolver(topics)
    resolvers.set(topics, resolve)
  }
  return resolve(name)
}
