import index from './stanfordIndex.json' with { type: 'json' }
import { epicFigure } from './thinkerPortraits.ts'

const normalize = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const entries = new Map<string, Set<string>>()
for (const [slug, title] of index) {
  const inverted = title.match(/^([^,:]+), ([^,:]+)$/)
  const qualified = title.match(/^([^,:]+): ([^,:]+)$/)
  for (const label of [title, inverted && inverted[2]+' '+inverted[1], qualified && qualified[2]+' '+qualified[1]]) {
    if (!label) continue
    const key = normalize(label), matches = entries.get(key) ?? new Set()
    matches.add(slug)
    entries.set(key, matches)
  }
}

entries.set('fictional entities', new Set(['fictional-entities']))

export function stanfordReference(name: string, aliases: string[], description = '') {
  const exact = entries.get(normalize(name))
  const matches = exact ?? new Set(aliases.flatMap(alias => [...(entries.get(normalize(alias)) ?? [])]))
  if (matches.size === 1) return { slug: [...matches][0], related: false }
  if (epicFigure(name) || /\b(fictional character|literary character|mythical character)\b/i.test(description)) {
    return { slug: 'fictional-entities', related: true }
  }
  return null
}

export interface StanfordEntry {
  title: string
  authors: string[]
  introduction: string
}

export const stanfordUrl = (slug: string) => 'https://plato.stanford.edu/entries/'+slug+'/'

const decoded = (text: string) => {
  const decoder = document.createElement('textarea')
  decoder.innerHTML = text.replaceAll('<','&lt;')
  return decoder.value
}

export async function loadStanfordEntry(slug: string, signal: AbortSignal): Promise<StanfordEntry> {
  const key = 'sep-entry-v1:'+slug
  let cached: {at: number; entry: StanfordEntry} | undefined
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    if (typeof value?.entry?.introduction === 'string' && typeof value.entry.title === 'string' && Array.isArray(value.entry.authors)) cached = value
  } catch { /* Private windows can disable local caching. */ }
  if (cached && Date.now()-cached.at < 7*86400000) return cached.entry
  try {
    const response = await fetch('/api/study/stanford-entry', {method:'POST', headers:{'content-type':'application/json','x-wv-client':'reading'}, body:JSON.stringify({slug}),signal})
    if (!response.ok) throw Error('Entry preview unavailable.')
    const result: StanfordEntry = await response.json()
    const entry = {title:decoded(result.title), authors:result.authors.map(decoded), introduction:decoded(result.introduction)}
    try { localStorage.setItem(key, JSON.stringify({at:Date.now(),entry})) } catch { /* The source is still readable. */ }
    return entry
  } catch (error) {
    if (cached && !signal.aborted) return cached.entry
    throw error
  }
}
