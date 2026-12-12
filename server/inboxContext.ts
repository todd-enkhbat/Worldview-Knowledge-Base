import { topicWords, words } from '../src/knowledge/retrieval.ts'
import type { Capture, Inbox, Suggestion } from '../src/capture/inbox.ts'
import type { CollectionsSnapshot } from '../src/workspace/collections.ts'
import type { KnowledgeSource } from '../src/knowledge/types.ts'
import type { WorldDb } from './worldDb.ts'

export const normalizeName = (name: string) => words(name.normalize('NFKD').replace(/\p{M}/gu, '')).join(' ')

function near(a: string, b: string) {
  if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false
  if (a.length < b.length) return near(b, a)
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return (
    i < a.length &&
    (a.slice(i + 1) === b.slice(i + Number(a.length === b.length)) ||
      (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)))
  )
}

export function permittedSource(db: WorldDb, id: string) {
  const source = db.corpus.row('sources', id) as KnowledgeSource | undefined
  if (!source || source.deleted || source.excluded || !source.aiAllowed) return
  if (source.nodeId) {
    const node = db.getNode(source.nodeId)
    if (!node || node.deletedAt !== null || node.corpusExcluded) return
  }
  return source
}

export function interpret(db: WorldDb, item: Capture, preferences: Inbox['preferences'], body = item.raw.trim()) {
  return interpretWith(item, preferences, body, {
    projects: db.getKv<CollectionsSnapshot>('collections.v1')?.collections.filter((p) => !p.deletedAt) ?? [],
    companies: db.crm.rows('companies', false),
    people: db.crm.rows('people', false).filter((p) => !p.mergedIntoId),
    search: (query) => db.searchKnowledge(query, { aiOnly: true, limit: 100 }).hits,
    source: (id) => permittedSource(db, id),
  })
}

interface MatchingContext {
  projects: { id: string; title: string; sourceIds: string[] }[]
  companies: { id: string; name: string; domain: string }[]
  people: {
    id: string
    fullName: string
    firstName: string
    lastName: string
    aliases?: unknown
    companyIds: string[]
    jobTitle: string
  }[]
  search: (query: string) => { sourceId: string; versionId: string; text: string }[]
  source: (id: string) => Pick<KnowledgeSource, 'id' | 'title' | 'tags' | 'currentVersionId'> | undefined
}

export function interpretWith(item: Capture, preferences: Inbox['preferences'], body: string, context: MatchingContext) {
  const text = [body, item.context].join('\n')
  const normalized = ' ' + normalizeName(text) + ' '
  const contains = (s: string) => !!s && normalized.includes(' ' + s + ' ')
  const suggestions: Suggestion[] = []
  function add(kind: Suggestion['kind'], target: string, name: string, reason: string, mention = '', group = '') {
    const id = kind + ':' + target
    if (!suggestions.some((x) => x.id === id)) suggestions.push({ id, kind, target, name, reason, mention, group })
  }
  const { projects, companies, people } = context
  const matched = projects.filter((p) => contains(normalizeName(p.title)))
  for (const p of matched) add('project', p.id, p.title, 'Project named in the note or context')
  const project = matched.length === 1 ? matched[0].id : ''

  const employers = new Map(companies.map((c) => [c.id, c.name]))
  for (const c of companies) {
    const clue = [c.name, c.domain].find((n) => contains(normalizeName(n)))
    if (clue) add('company', c.id, c.name, 'Mentioned “' + clue + '”')
  }
  const names = [...new Set(text.match(/\b\p{Lu}[\p{L}'-]{2,}/gu) ?? [])].slice(0, 100)
  const possible = names.map(normalizeName)

  const namedFirsts = new Set(
    people.flatMap((p) => {
      const full = normalizeName(p.fullName || p.firstName + ' ' + p.lastName)
      const first = normalizeName(p.firstName || p.fullName.split(' ')[0])
      return full !== first && contains(full) ? [first] : []
    }),
  )
  for (const p of people) {
    const name = p.fullName || [p.firstName, p.lastName].join(' ').trim()
    const full = normalizeName(name),
      first = normalizeName(p.firstName || name.split(' ')[0])
    const remembered = preferences.find((x) => x.person === p.id && x.project === project && contains(x.mention))
    const aliases = Array.isArray(p.aliases) ? p.aliases.filter((x): x is string => typeof x === 'string') : []
    const exact = contains(full) && full !== first
    if (!exact && namedFirsts.has(first)) continue
    const mention = exact
      ? full
      : contains(first)
        ? first
        : (aliases.map(normalizeName).find(contains) ?? remembered?.mention ?? possible.find((w) => near(first, w)))
    if (!mention) continue
    const employer = p.companyIds
      .map((id) => employers.get(id))
      .filter(Boolean)
      .join(', ')
    const clue =
      remembered?.mention === mention && !exact
        ? 'Previously confirmed here'
        : exact
          ? 'Full name'
          : mention === first
            ? 'First name'
            : 'Possible spelling or alias'
    add(
      'person',
      p.id,
      name,
      clue + ' “' + mention + '”' + (employer ? ' · ' + employer : p.jobTitle ? ' · ' + p.jobTitle : ''),
      mention,
      'Who is “' + mention + '”?',
    )
  }
  for (const m of text.matchAll(
    /\b(?:met with|met|with|call|email|contact|from|ask|introduce|meeting with) +(\p{Lu}[\p{L}'-]+(?: +\p{Lu}[\p{L}'-]+)?)/giu,
  )) {
    const name = m[1]
      .split(' ')
      .filter((s) => /^\p{Lu}/u.test(s))
      .join(' ')
    if (
      !name ||
      suggestions.some(
        (x) =>
          normalizeName(x.name) === normalizeName(name) ||
          x.mention === normalizeName(name) ||
          x.mention === normalizeName(name.split(' ')[0]) ||
          x.mention.startsWith(normalizeName(name) + ' '),
      )
    )
      continue
    add('contact', normalizeName(name), name, 'Possible new person · “' + m[0] + '”')
  }
  const terms = new Set(topicWords(text, 40).filter((t) => t.length <= 120))
  const hits = context.search([...terms].join(' '))
  const sources = new Map<string, NonNullable<ReturnType<MatchingContext['source']>>>()
  for (const id of new Set(hits.map((hit) => hit.sourceId))) {
    const source = context.source(id)
    if (source) sources.set(id, source)
  }
  const tags = new Set<string>()
  const related = new Map<string, string[]>()
  for (const s of sources.values()) {
    for (const tag of s.tags) if (tag.length <= 120 && contains(normalizeName(tag))) tags.add(tag)
  }
  for (const p of hits) {
    const s = sources.get(p.sourceId)
    if (!s || p.versionId !== s.currentVersionId) continue
    const overlap = [...new Set(words(s.title + ' ' + p.text).filter((t) => terms.has(t)))]
    if (overlap.length >= 2 && overlap.length > (related.get(s.id)?.length ?? 0)) related.set(s.id, overlap)
  }
  for (const [id, overlap] of [...related].sort((a, b) => b[1].length - a[1].length).slice(0, 5)) {
    const s = sources.get(id)!
    add('note', id, s.title, 'Shared terms · ' + overlap.slice(0, 4).join(', '))
    for (const p of projects) if (p.sourceIds.includes(id)) add('project', p.id, p.title, 'Contains “' + s.title + '”')
  }
  for (const m of text.matchAll(
    /(?:^|[.!?\n]\s*)((?:follow up|remind me|remember to|to[- ]?do:?|call|email|send|schedule|(?:i |we )?(?:need to|should))\s+[^.!?\n]{2,500})/gim,
  )) {
    add('task', String(m.index), m[1], 'Possible to-do from this note')
  }
  item.dates = [
    ...new Set(
      text.match(
        /\b(?:\d{1,4}[-/]\d{1,2}(?:[-/]\d{1,4})?|(?:today|tomorrow|yesterday)|(?:(?:this|last|next) )?(?:week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w* \d{1,2}(?:,? \d{4})?)\b/gi,
      ) ?? [],
    ),
  ]
  item.urls = [...new Set((text.match(/https?:\/\/[^\s<>"']+/gi) ?? []).map((s) => s.replace(/[.,;)]+$/, '')))]
  item.suggestions = suggestions.slice(0, 150)
  const selected = item.suggestions
    .filter((x) => {
      if (x.kind === 'person')
        return !x.reason.startsWith('Possible') && suggestions.filter((y) => y.group === x.group).length === 1
      return x.kind === 'company' || (x.kind === 'project' && x.target === project)
    })
    .map((x) => x.id)
  item.fields = {
    title: (body.split('\n')[0] || item.files[0]?.name || 'New note').slice(0, 120),
    body,
    summary: '',
    topics: (tags.size
      ? [...tags]
      : [...terms].filter(
          (t) =>
            !possible.includes(t) &&
            !['week', 'tomorrow', 'follow', 'next', 'yesterday', 'today', 'should', 'meeting', 'month'].includes(t) &&
            t.length <= 120,
        )
    ).slice(0, 4),
    selected,
    remember: [],
  }
  item.status = 'review'
}
