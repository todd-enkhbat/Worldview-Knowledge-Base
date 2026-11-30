import { htmlToText } from './fetchUrl.ts'
import type { StanfordEntry } from '../src/reading/stanford.ts'

const cache = new Map<string, { expires: number; entry: StanfordEntry }>()
const plain = (s: string) => htmlToText(s).replace(/\s+/g, ' ').trim()

export function readStanfordEntry(html: string): StanfordEntry {
  const title = plain(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '')
  const preamble = html.match(/id=["']preamble["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? ''
  const text = plain(preamble.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? '')
  if (!title || !text) throw Error('Stanford entry text unavailable.')
  const words = text.split(' ')
  const excerpt = words.slice(0,25).join(' ')
  const complete = excerpt.match(/^.*?[.!?](?=\s|$)/)?.[0]
  const introduction = complete && complete.length >= 55 ? complete : excerpt + (words.length > 25 ? '…' : '')
  const authors = [...html.matchAll(/<meta\s+name="citation_author"\s+content="([^"]+)"/gi)].map(hit => plain(hit[1]).split(', ').reverse().join(' '))
  return {title, authors, introduction}
}

export async function stanfordEntry(slug: unknown) {
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,100}$/.test(slug)) throw Error('Invalid encyclopedia entry.')
  const cached = cache.get(slug)
  if (cached && cached.expires > Date.now()) return cached.entry
  const response = await fetch('https://plato.stanford.edu/entries/'+slug+'/', {redirect:'error',signal:AbortSignal.timeout(10000)})
  if (!response.ok || !response.body) throw Error('Stanford entry unavailable.')
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let html = '', size = 0
  try {
    while (size < 256000 && !/id=["']main-text["']/.test(html)) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.length
      html += decoder.decode(part.value, {stream:true})
    }
  } finally { await reader.cancel() }
  const entry = readStanfordEntry(html)
  if (cache.size >= 512) cache.delete(cache.keys().next().value!)
  cache.set(slug, {entry, expires: Date.now()+86400000})
  return entry
}
