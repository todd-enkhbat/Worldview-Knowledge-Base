import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import type { Definition } from '../src/study/dictionaryTypes.ts'
import { normalizeTerm, type Sense } from '../src/study/model.ts'

const path = fileURLToPath(new URL('./lexicon/oewn-2025.sqlite', import.meta.url))
export const dictionaryKey = (term: string) => normalizeTerm(term.replace(/[’‘]/g, "'").replace(/[‐‑]/g, '-'))
type WordRow = { term: string; label: string; senses: string; related: string }
function definition(row: WordRow, parts?: Set<string>): Definition {
  const all = JSON.parse(row.senses) as Sense[]
  const counts = new Map<string, number>()
  for (const sense of all) counts.set(sense.pos, (counts.get(sense.pos) ?? 0) + 1)
  const senses = (parts?.size ? all.filter(sense => parts.has(sense.pos)) : all)
    .sort((a, b) => (counts.get(b.pos) ?? 0) - (counts.get(a.pos) ?? 0))
  const synonyms = JSON.parse(row.related) as Record<string, string[]>
  return {
    term: row.label, language: 'en', name: 'English', senses,
    related: synonyms[senses[0]?.pos] ?? [], source: 'Open English WordNet',
  }
}

function baseForms(term: string) {
  const forms = new Set<string>()
  for (const [ending, replacements] of [
    ['ies', ['y', 'ie']], ['ves', ['f', 'fe']], ['es', ['', 'e']], ['s', ['']],
    ['ing', ['', 'e']], ['ied', ['y']], ['ed', ['', 'e']], ['est', ['', 'e']], ['er', ['', 'e']],
  ] as const) {
    if (!term.endsWith(ending) || term.length < ending.length + 3) continue
    const stem = term.slice(0, -ending.length)
    for (const replacement of replacements) forms.add(stem + replacement)
    if (/([b-df-hj-np-tv-z])\1$/i.test(stem)) forms.add(stem.slice(0, -1))
  }
  return [...forms]
}

// The distance treats a swapped pair as one typo. Candidates are bounded by the index.
function distance(a: string, b: string) {
  const grid = Array.from({ length: a.length + 1 }, (_, i) => [i])
  grid[0] = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    grid[i][j] = Math.min(grid[i - 1][j] + 1, grid[i][j - 1] + 1, grid[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]))
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) grid[i][j] = Math.min(grid[i][j], grid[i - 2][j - 2] + 1)
  }
  return grid[a.length][b.length]
}

export function lookupWordNet(value: string) {
  const query = dictionaryKey(value)
  if (!query || query.length > 160) return { definitions: [], suggestions: [] }
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const exact = db.prepare('SELECT * FROM entries WHERE term=?')
    const row = exact.get(query) as WordRow | undefined
    if (row) return { definitions: [definition(row)], suggestions: [] }
    const inflections = db.prepare('SELECT entries.*, forms.pos FROM forms JOIN entries USING(term) WHERE form=? ORDER BY length(term), term LIMIT 12')
      .all(query) as (WordRow & { pos: string })[]
    const forms = [...new Map(inflections.map(row => [row.term, row])).values()] as WordRow[]
    // Only resolve a base form automatically when the available candidates agree.
    if (!forms.length) for (const form of baseForms(query)) {
      const row = exact.get(form) as WordRow | undefined
      if (row) forms.push(row)
    }
    if (forms.length === 1) return { definitions: [definition(forms[0], new Set(inflections.map(row => row.pos)))], suggestions: [] }
    const terms = new Set<string>([query])
    const prefix = db.prepare('SELECT label FROM entries WHERE term>=? AND term<? ORDER BY length(term),term LIMIT 18')
    const matches = prefix.all(query, query + '\uffff').map(row => String(row.label))
    const grams = new Set<string>()
    for (const word of query.match(/[\p{L}\p{M}\d]+/gu) ?? []) {
      for (let index = 0; index + 3 <= word.length && grams.size < 12; index++) grams.add('"' + word.slice(index, index + 3) + '"')
    }
    const close = grams.size ? db.prepare(`SELECT label FROM search JOIN entries ON search.rowid=entries.rowid
      WHERE search MATCH ? AND length(entries.term) BETWEEN ? AND ? ORDER BY rank LIMIT 180`)
      .all([...grams].join(' OR '), Math.max(1, query.length - 3), query.length + 3) : []
    // Very short words have no trigrams. The same bounded query also covers a missing first letter.
    const short = query.length < 5 ? prefix.all(query[0], query[0] + '\uffff') : []
    const maxDistance = query.length < 4 ? 1 : query.length < 8 ? 2 : 3
    const ranked = [...close, ...short].map(row => String(row.label))
      .map(label => {
        const candidate = dictionaryKey(label)
        let shared = 0
        for (let index = 1; index <= Math.min(query.length, candidate.length); index++) {
          if (query.slice(0, index) === candidate.slice(0, index)) shared++
          if (query.slice(-index) === candidate.slice(-index)) shared++
        }
        return { label, score: distance(query, candidate), shared }
      })
      .filter(row => row.score <= maxDistance)
      .sort((a,b) => a.score - b.score || b.shared - a.shared || a.label.length - b.label.length || a.label.localeCompare(b.label))
    const suggestions = [...forms.map(row => row.label), ...ranked.map(row => row.label), ...matches]
      .filter(label => { const normalized = dictionaryKey(label); if (terms.has(normalized)) return false; terms.add(normalized); return true })
      .slice(0, 6)
    return { definitions: [], suggestions }
  } finally { db.close() }
}
