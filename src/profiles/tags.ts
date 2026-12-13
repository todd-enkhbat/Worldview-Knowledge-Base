import type { ReadingSnapshot } from '../reading/types.ts'

export const tagKey = (text:string) => text.normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase()
export function uniqueTags(tags:string[]) {
  const values = new Map<string,string>()
  for (const raw of tags) {
    const label = raw.normalize('NFC').trim().replace(/^#+\s*/, '').replace(/\s+/gu,' ')
    if (label && !values.has(tagKey(label))) values.set(tagKey(label), label)
  }
  return [...values.values()]
}

// Keep each tag on its original record across links, unlinks and author-to-notebook upgrades.
export function changeTags(snapshot:ReadingSnapshot, owner:string, aliases:string[], add:string[], remove?:string) {
  const keys = new Set([owner,...aliases])
  const rows = snapshot.profileTags ?? []
  const existing:string[] = []
  for (const row of rows) {
    if (!keys.has(row.key)) continue
    if (remove) row.tags = row.tags.filter(tag=>tagKey(tag)!==tagKey(remove))
    existing.push(...row.tags)
  }
  const additions = uniqueTags(add).filter(label=>!existing.some(tag=>tagKey(tag)===tagKey(label)))
  if (additions.some(tag=>tag.length>48)) throw new Error('Use 48 characters or fewer per tag.')
  if (additions.length) {
    const target = rows.find(r=>r.key===owner)
    if ((target?.tags.length ?? 0) + additions.length > 100) throw new Error('Use up to 100 tags per profile.')
    if (target) target.tags.push(...additions)
    else rows.push({key:owner,tags:additions})
  }
  snapshot.profileTags = rows.filter(row=>row.tags.length)
}
