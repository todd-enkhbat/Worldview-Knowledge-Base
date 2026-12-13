import type { ReadingSnapshot, ReadingTopic } from './types.ts'
import { canonicalThinker, sameThinkerIdentity } from './thinkerIdentity.ts'

/** Keep old IDs as redirects so retained writing and immutable citations stay valid. */
function retainedEntries<T extends {id:string}>(entries:T[]):T[] {
  const byId=new Map<string,T>()
  for (const entry of entries) {
    const prior=byId.get(entry.id)
    if (!prior) byId.set(entry.id,entry)
    else if (JSON.stringify(prior)!==JSON.stringify(entry)) { const copy={...entry,id:crypto.randomUUID()}; byId.set(copy.id,copy) }
  }
  return [...byId.values()]
}
export function consolidateThinkers(snapshot: ReadingSnapshot): number {
  const groups: ReadingTopic[][] = []
  for (const topic of snapshot.topics.filter(topic => topic.thinker)) {
    const group = groups.find(group => group.some(member => sameThinkerIdentity(member,topic)) && new Set([...group,topic].flatMap(t => t.profile?.crmId !== undefined ? [t.profile.crmId] : [])).size <= 1 && new Set([...group,topic].flatMap(t => t.wikidataId ? [t.wikidataId] : [])).size <= 1)
    if (group) group.push(topic); else groups.push([topic])
  }
  const redirects = new Map<string,string>()
  for (const group of groups.filter(group => group.length > 1)) {
    const target = canonicalThinker(group)!
    // Prefer the spelling with diacritics, keeping the oldest stable profile ID.
    const preferred = [...group].sort((a,b) => (b.name.normalize('NFD').match(/\p{M}/gu)?.length ?? 0)-(a.name.normalize('NFD').match(/\p{M}/gu)?.length ?? 0))[0]
    const aliases = [...new Set(group.flatMap(topic => [topic.name,...topic.aliases ?? []]))]
    target.name = preferred.name
    target.aliases = aliases.filter(name => name !== target.name)
    if (target.aliases.length > 50) throw Error('These profiles have too many aliases to combine automatically.')
    target.previousIds = [...new Set(group.flatMap(topic => [topic.id,...topic.previousIds ?? []]))].filter(id => id !== target.id)
    if (target.previousIds.length > 1000) throw Error('Too many duplicate profile IDs to consolidate safely.')
    for (const topic of group) {
      if (topic.id !== target.id) redirects.set(topic.id,target.id)
      if (!target.portrait && !target.skipPortraitLookup && topic.portrait) {
        target.portrait = topic.portrait
        target.portraitSource = topic.portraitSource
        target.portraitPage = topic.portraitPage
      }
      if (topic.profile) target.profile = { ...topic.profile, ...target.profile }
      target.wikidataId ??= topic.wikidataId
      target.publicDescription ??= topic.publicDescription
    }
    target.profileNotes = retainedEntries(group.flatMap(topic => topic.profileNotes ?? []))
    target.connections = retainedEntries(group.flatMap(topic => topic.connections ?? []))
    target.updatedAt = Date.now()
  }
  if (!redirects.size) return 0
  snapshot.topics = snapshot.topics.filter(topic => !redirects.has(topic.id))
  const id = (value:string) => redirects.get(value) ?? value
  for (const topic of snapshot.topics) {
    for (const link of topic.connections ?? []) link.targetId=id(link.targetId)
    for (const note of topic.profileNotes ?? []) for (const mention of note.mentions ?? []) if(mention.targetId) mention.targetId=id(mention.targetId)
  }
  for (const item of snapshot.items) item.topicIds=[...new Set(item.topicIds.map(id))]
  for (const highlight of snapshot.highlights) if(highlight.topicId) highlight.topicId=id(highlight.topicId)
  for (const folder of snapshot.folders) if(folder.linkedTopicId) folder.linkedTopicId=id(folder.linkedTopicId)
  for (const link of snapshot.connections) for (const end of [link.from,link.to]) if(end.kind==='topic') end.id=id(end.id)
  for (const view of snapshot.savedViews ?? []) view.topic=id(view.topic)
  return redirects.size
}
