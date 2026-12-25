import { shouldPublishSnapshot } from '../data/worldState.ts'
import type { WritingNode } from '../writing/types.ts'
import { changeTags } from '../profiles/tags.ts'
import { consolidateThinkers } from './thinkerMerge.ts'
import { resolveThinker, thinkerAliases, thinkerNamesMatch } from './thinkerIdentity.ts'
import { canMoveFolder, folderTrail } from './hierarchy.ts'
import type { ReadingFolder } from './types.ts'
import { create } from 'zustand'
import { compareAndSwapWorldState, getStore, getWorldGeneration, isRepoReady, subscribeRepo, useRepoStatus } from '../data/repo.ts'
import type { WorldStore } from '../data/WorldStore.ts'
import type { KnowledgeSnapshot } from '../knowledge/types.ts'
import { applyReadingHighlight, applyReadingItem, decodeReading, emptyReading, pdfHighlightSchema, folderSchema, readingName, validateReadingHighlightPatch } from './model.ts'
import { READING_KV, type HighlightInput, type ReadingConnection, type ReadingEndpoint, type ReadingHighlight, type ReadingItemPatch, type ReadingPdfHighlight, type ReadingRelation, type ReadingSavedView, type ReadingSnapshot, type ReadingTopic } from './types.ts'
import { useBookshelf } from '../bookshelf/store.ts'
import { useWriting } from '../writing/store.ts'
export * from './types.ts'
export * from './model.ts'

export const useReading = create<ReadingSnapshot & { loaded: boolean; busy: boolean; error: string | null }>()(() => ({ ...emptyReading(), loaded: false, busy: false, error: null }))
let boundStore: WorldStore | null = null, generation = 0
let queue: Promise<unknown> = Promise.resolve()
const cleanup: (() => void)[] = []
const publisher = Symbol('reading')
let opening: { epoch: number; promise: Promise<void> } | undefined
interface Scope { store: WorldStore; generation: number; replacement: number }
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const scope = (): Scope | null => isRepoReady() ? { store: getStore(), generation, replacement: getWorldGeneration() } : null
const current = (value: Scope) => isRepoReady() && getStore() === value.store && boundStore === value.store && generation === value.generation && getWorldGeneration() === value.replacement
const changed = () => new Error('The active workspace changed. Open this reading item again before saving.')
function publish(snapshot: ReadingSnapshot) { useReading.setState({ profileTags:undefined, ...snapshot, loaded: true, error: null }) }

export function resetReading(): void {
  generation++
  queue = Promise.resolve()
  for (const stop of cleanup.splice(0)) stop()
  boundStore = null
  useReading.setState({ profileTags:undefined, ...emptyReading(), loaded: false, busy: false, error: null })
}
export async function refreshReading(): Promise<void> {
  if (!isRepoReady()) return
  if (boundStore !== getStore()) return initializeReading()
  const active = scope()!
  try {
    const snapshot = decodeReading(await active.store.getKv(READING_KV))
    if (current(active) && shouldPublishSnapshot(snapshot, useReading.getState())) publish(snapshot)
  } catch (error) { if (current(active)) useReading.setState({ error: message(error) }); throw error }
}
export async function initializeReading(): Promise<void> {
  if (!isRepoReady()) return
  const store = getStore()
  if (boundStore !== store) {
    resetReading(); boundStore = store
    cleanup.push(subscribeRepo((change) => {
      if (change.type === 'kv' && change.localPublisher === publisher) return
      if (boundStore !== store || !isRepoReady() || getStore() !== store) return
      if (change.type === 'wipe' || change.type === 'import') { generation++; queue = Promise.resolve(); useReading.setState({ profileTags:undefined, ...emptyReading(), loaded: false, busy: false, error: null }) }
      if (change.type === 'wipe' || change.type === 'import' || change.type === 'kv' && change.keys.includes(READING_KV)) void refreshReading().catch(() => {})
    }))
    cleanup.push(useRepoStatus.subscribe((status) => { if (!status.ready && boundStore === store) resetReading() }))
  }
  if (opening?.epoch === generation) return opening.promise
  const request = { epoch: generation, promise: refreshReading() }
  opening = request
  try { await request.promise } finally { if (opening === request) opening = undefined }
}

function mutate<T>(change: (snapshot: ReadingSnapshot, corpus: KnowledgeSnapshot) => T, needsCorpus = true): Promise<T> {
  if (!isRepoReady()) return Promise.reject(new Error('Open a workspace before changing reading data.'))
  const initialization = boundStore === getStore() && useReading.getState().loaded ? null : initializeReading()
  void initialization?.catch(() => {})
  const requestedStore = getStore(), replacement = getWorldGeneration(), requestedGeneration = generation
  const task = queue.catch(() => {}).then(async () => {
    await initialization
    if (!isRepoReady() || getStore() !== requestedStore || getWorldGeneration() !== replacement || generation !== requestedGeneration) throw changed()
    const active = scope()!
    if (!useRepoStatus.getState().writer) throw new Error('This workspace is read only.')
    if (useRepoStatus.getState().interruptedImport) throw new Error('Finish restore recovery before changing reading data.')
    useReading.setState({ busy: true, error: null })
    try {
      const [snapshot, corpus] = await Promise.all([requestedStore.getKv(READING_KV).then(decodeReading), needsCorpus ? requestedStore.getKv<KnowledgeSnapshot>('knowledge.v1') : undefined])
      if (!current(active)) throw changed()
      const expected = snapshot.revision
      const before = JSON.stringify(snapshot)
      consolidateThinkers(snapshot)
      const result = change(snapshot, corpus ?? { schemaVersion: 1, revision: 0, sources: [], versions: [], passages: [], imports: [], proposals: [], jobs: [] })
      if (before === JSON.stringify(snapshot)) {
        if (shouldPublishSnapshot(snapshot, useReading.getState())) publish(snapshot)
        return structuredClone(result)
      }
      decodeReading(snapshot)
      snapshot.revision++
      if (!current(active)) throw changed()
      await compareAndSwapWorldState(READING_KV, snapshot, expected, publisher)
      if (!current(active)) throw changed()
      publish(snapshot)
      return structuredClone(result)
    } catch (error) {
      if (current(active)) { await refreshReading().catch(() => {}); useReading.setState({ error: message(error) }) }
      throw error
    } finally { if (current(active)) useReading.setState({ busy: false }) }
  })
  queue = task
  return task
}
function sourceOf(corpus: KnowledgeSnapshot, sourceId: string, included = false) {
  const source = corpus.sources.find((entry) => entry.id === sourceId && !entry.deleted && (!included || !entry.excluded))
  if (!source) throw new Error('This source is no longer available for reading.')
  return source
}
function folderOf(snapshot: ReadingSnapshot, id: string) { const item = snapshot.folders.find((entry) => entry.id === id && entry.deletedAt == null); if (!item) throw new Error('This reading folder is no longer available.'); return item }
function topicOf(snapshot: ReadingSnapshot, id: string) { const item = snapshot.topics.find((entry) => entry.id === id || entry.previousIds?.includes(id)); if (!item) throw new Error('This topic is no longer available.'); return item }
const normalized = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase().replace(/[-_\s]+/g, ' ')

export function createFolder(name: string | null, parentId: string | null = null, details: Partial<Pick<ReadingFolder, 'kind' | 'typeLabel' | 'description' | 'icon' | 'iconAssetId' | 'coverAssetId' | 'coverPreset' | 'coverPosition'>> = {}) {
  return mutate((snapshot) => {
    let label = name ?? 'New folder'
    if (name === null) {
      const siblings = new Set(snapshot.folders.filter(folder => !folder.deletedAt && folder.parentId === parentId).map(folder => normalized(folder.name)))
      for (let suffix = 2; siblings.has(normalized(label)); suffix++) label = 'New folder ' + suffix
    }
    const clean = readingName(label)
    if (parentId) folderOf(snapshot, parentId)
    const existing = snapshot.folders.find((entry) => entry.deletedAt == null && entry.parentId === parentId && normalized(entry.name) === normalized(clean))
    if (existing) return existing
    const folder: ReadingFolder = { ...details, id: crypto.randomUUID(), name: clean, parentId, createdAt: Date.now(), deletedAt: null }
    if (folder.kind === 'concept') { folder.linkedTopicId = folder.id; snapshot.topics.push({ id: folder.id, name: folder.name, createdAt: folder.createdAt }) }
    snapshot.folders.push(folder); return folder
  }, false)
}
export function renameFolder(id: string, name: string) {
  return mutate((snapshot) => { const folder = folderOf(snapshot, id), clean = readingName(name); if (snapshot.folders.some((entry) => entry.id !== id && entry.deletedAt == null && entry.parentId === folder.parentId && normalized(entry.name) === normalized(clean))) throw new Error('A folder with this name already exists here.'); folder.name = clean; return folder })
}
/** Every kind is a container; moving checks ancestry before committing one revision. */
export function updateFolder(id: string, patch: Partial<Omit<ReadingFolder, 'id' | 'createdAt' | 'deletedAt'>>) {
  return mutate(snapshot => {
    const folder = folderOf(snapshot, id)
    if (!folderSchema.omit({ id: true, createdAt: true, deletedAt: true }).partial().strict().safeParse(patch).success) throw new Error('These folder details are invalid.')
    const parentId = patch.parentId === undefined ? folder.parentId : patch.parentId
    if (parentId) folderOf(snapshot, parentId)
    if (!canMoveFolder(snapshot.folders, id, parentId)) throw new Error('A page cannot be moved inside itself or one of its descendants.')
    const name = patch.name === undefined ? folder.name : readingName(patch.name)
    if (snapshot.folders.some(entry => entry.id !== id && !entry.deletedAt && entry.parentId === parentId && normalized(entry.name) === normalized(name))) throw new Error('A page with this name already exists here.')
    Object.assign(folder, patch, { name, parentId })
    if (folder.kind === 'concept' && !folder.linkedTopicId) { folder.linkedTopicId = folder.id; snapshot.topics.push({ id: folder.id, name: folder.name, createdAt: Date.now() }) }
    if (folder.linkedTopicId) {
      const topic = snapshot.topics.find(topic => topic.id === folder.linkedTopicId)
      if (topic && topic.id === folder.id) topic.name = name
      for (const item of snapshot.items) if (folderTrail(snapshot.folders, item.folderId).some(entry => entry.id === folder.id)) item.topicIds = [...new Set([...item.topicIds, folder.linkedTopicId])]
    }
    return folder
  }, false)
}
export function deleteFolder(id: string): Promise<void> {
  return mutate((snapshot) => { const folder = folderOf(snapshot, id); const siblings = snapshot.folders.filter(entry => !entry.deletedAt && entry.id !== id && entry.parentId === folder.parentId); if (snapshot.folders.some(child => !child.deletedAt && child.parentId === id && siblings.some(sibling => normalized(sibling.name) === normalized(child.name)))) throw new Error('A child page has the same name as a page in the parent folder. Rename or move that child before removing this page.'); for (const entry of snapshot.items) if (entry.folderId === id) entry.folderId = folder.parentId; for (const child of snapshot.folders) if (child.parentId === id) child.parentId = folder.parentId; folder.deletedAt = Date.now() })
}
export function updateReadingItem(sourceId: string, patch: ReadingItemPatch) { return mutate((snapshot, corpus) => { sourceOf(corpus, sourceId); return applyReadingItem(snapshot, sourceId, patch) }) }
/** A single revision applies the whole filing operation or changes nothing. Originals are untouched. */
export function bulkUpdateReadingItems(sourceIds: string[], patch: ReadingItemPatch, options: { addTopicId?: string } = {}) {
  return mutate((snapshot, corpus) => {
    const ids = [...new Set(sourceIds)]
    if (!ids.length || ids.length > 500) throw new Error('Choose between 1 and 500 files for one filing action.')
    for (const id of ids) {
      if (id.startsWith('writing:')) { if (!useWriting.getState().docs.some((doc) => `writing:${doc.id}` === id && !doc.archivedAt)) throw new Error('A selected writing document is no longer available.') }
      else if (id.startsWith('book:')) { if (!useBookshelf.getState().books.some(book => 'book:' + book.id === id && !book.archivedAt)) throw new Error('A selected edition is no longer on the bookshelf.') }
      else sourceOf(corpus, id)
    }
    if (options.addTopicId) topicOf(snapshot, options.addTopicId)
    return ids.map((id) => applyReadingItem(snapshot, id, { ...patch, ...(options.addTopicId ? { topicIds: [...new Set([...(snapshot.items.find((item) => item.sourceId === id)?.topicIds ?? []), options.addTopicId])] } : {}) }))
  }, sourceIds.some(id => !id.startsWith('writing:') && !id.startsWith('book:')))
}
export function saveReadingView(input: Omit<ReadingSavedView, 'id' | 'createdAt'>) {
  return mutate((snapshot) => {
    const view = { ...input, name: readingName(input.name), id: crypto.randomUUID(), createdAt: Date.now() }
    if ((snapshot.savedViews?.length ?? 0) >= 100) throw new Error('You have 100 saved views. Remove one before saving another.')
    snapshot.savedViews = [...(snapshot.savedViews ?? []), view]
    return view
  })
}
export function removeReadingView(id: string): Promise<void> { return mutate((snapshot) => { snapshot.savedViews = snapshot.savedViews?.filter((view) => view.id !== id) ?? [] }) }
export function addPdfHighlight(input: Omit<ReadingPdfHighlight, 'id' | 'createdAt' | 'updatedAt' | 'note' | 'color'> & Partial<Pick<ReadingPdfHighlight, 'note' | 'color'>>) {
  return mutate((snapshot, corpus) => {
    sourceOf(corpus, input.sourceId)
    if (!corpus.versions.some((version) => version.id === input.versionId && version.sourceId === input.sourceId)) throw new Error('Reopen the retained PDF version before highlighting it.')
    const now = Date.now(), entry = { ...input, note: input.note ?? '', color: input.color ?? 'yellow', id: crypto.randomUUID(), createdAt: now, updatedAt: now }
    if (!pdfHighlightSchema.safeParse(entry).success) throw new Error('Choose text inside one PDF page before saving a highlight.')
    snapshot.pdfHighlights = [...(snapshot.pdfHighlights ?? []), entry]
    return entry
  })
}
export function updatePdfHighlight(id: string, patch: Pick<Partial<ReadingPdfHighlight>, 'note' | 'color'>) {
  return mutate((snapshot) => { validateReadingHighlightPatch(patch); const entry = snapshot.pdfHighlights?.find((highlight) => highlight.id === id); if (!entry) throw new Error('This PDF highlight is no longer available.'); Object.assign(entry, patch, { updatedAt: Date.now() }); return entry })
}
export function removePdfHighlight(id: string): Promise<void> { return mutate((snapshot) => { snapshot.pdfHighlights = snapshot.pdfHighlights?.filter((entry) => entry.id !== id) ?? [] }) }
export function recordReadingProgress(sourceId: string, input: { progress: number; position?: number }) {
  return mutate((snapshot, corpus) => {
    sourceOf(corpus, sourceId)
    const prior = snapshot.items.find((entry) => entry.sourceId === sourceId)
    return applyReadingItem(snapshot, sourceId, { ...input, progress: Math.max(prior?.progress ?? 0, input.progress), lastOpenedAt: Date.now() })
  })
}
export function addHighlight(input: HighlightInput) { return mutate((snapshot, corpus) => { sourceOf(corpus, input.sourceId); return applyReadingHighlight(snapshot, input, corpus.versions) }) }
export function updateHighlight(id: string, patch: { note?: string; color?: ReadingHighlight['color'] }) {
  return mutate((snapshot) => { validateReadingHighlightPatch(patch); const item = snapshot.highlights.find((entry) => entry.id === id); if (!item) throw new Error('This highlight is no longer available.'); Object.assign(item, patch, { updatedAt: Date.now() }); return item })
}
export function removeHighlight(id: string): Promise<void> { return mutate((snapshot) => { snapshot.highlights = snapshot.highlights.filter((entry) => entry.id !== id) }) }
function noteText(text: string) { const clean = text.trim(); if (!clean || clean.length > 100000) throw new Error('Write a note of 1 to 100,000 characters.'); return clean }
export function addReadingNote(sourceId: string, text: string, body?: 'markdown' | WritingNode) {
  return mutate((snapshot, corpus) => {
    sourceOf(corpus, sourceId)
    const now = Date.now()
    const note = {
      id: crypto.randomUUID(), sourceId, text: noteText(text), createdAt: now, updatedAt: now,
      ...(body === 'markdown' ? { format:body } : body ? { content:body } : {}),
    }
    snapshot.notes.push(note)
    return note
  })
}
export function updateReadingNote(id: string, text: string, body?: 'markdown' | WritingNode) {
  return mutate(snapshot => {
    const note = snapshot.notes.find(entry => entry.id === id)
    if (!note) throw new Error('This reading note is no longer available.')
    note.text = noteText(text)
    delete note.content
    delete note.format
    if (body === 'markdown') note.format = body
    else if (body) note.content = body
    note.updatedAt = Date.now()
    return note
  })
}
export function removeReadingNote(id: string): Promise<void> { return mutate((snapshot) => { snapshot.notes = snapshot.notes.filter((entry) => entry.id !== id) }) }
const topicTerms = (topic: ReadingTopic) => [topic.name, ...(topic.aliases ?? [])].map(normalized)
export function updateProfileTags(key:string, aliases:string[], add:string[], remove?:string) {
  return mutate(snapshot=>changeTags(snapshot,key,aliases,add,remove), false)
}
export function mergeDuplicateThinkers() { return mutate(snapshot => consolidateThinkers(snapshot), false) }
function resolveReadingTopic(snapshot: ReadingSnapshot, name: string): ReadingTopic {
  const clean = readingName(name), existing = resolveThinker(clean, snapshot.topics) ?? snapshot.topics.find(topic => topicTerms(topic).includes(normalized(clean)))
  if (existing) return existing
  const topic = { id: crypto.randomUUID(), name: clean, createdAt: Date.now() }
  snapshot.topics.push(topic)
  return topic
}
/** Save a name file locally. Never resolve a selected contact by a fuzzy name or send it for enrichment. */
export function saveNameFile(name: string, topicId?: string, patch: import('./types.ts').ProfileFacts = {}) {
  return mutate(snapshot => {
    const clean = readingName(name)
    const existing = snapshot.topics.find(t => topicId ? t.id === topicId || t.previousIds?.includes(topicId) : topicTerms(t).includes(normalized(clean)))
    if (topicId && !existing) throw Error('This profile changed. Reopen it before saving.')
    if (existing && !existing.thinker) throw Error('Open this concept in Profiles and choose “Mark as person” first.')
    if (!topicId && existing && Object.keys(patch).length) throw Error('Open the existing name file to edit or link it.')
    if (patch.crmId && snapshot.topics.some(t => t !== existing && t.profile?.crmId === patch.crmId)) throw Error('That contact already has a name file. Unlink it there first.')
    const topic: ReadingTopic = existing ?? { id: crypto.randomUUID(), name: clean, createdAt: Date.now(), thinker: true }
    if (!existing) snapshot.topics.push(topic)
    if (Object.keys(patch).length) {
      topic.profile = { ...topic.profile, ...patch }
      if (patch.crmId) topic.skipPortraitLookup = true
      topic.updatedAt = Date.now()
    }
    return topic
  }, false)
}

/** Keep the original topic ID, aliases, source links and writing anchors when classifying a person. */
export function markTopicAsPerson(id: string) {
  return mutate(snapshot => {
    const topic = topicOf(snapshot, id)
    if (topic.thinker) return topic
    if (resolveThinker(topic.name, snapshot.topics)) throw Error('A similar person already exists. Check their name file before changing this concept.')
    topic.thinker = true
    topic.skipPortraitLookup = true
    topic.updatedAt = Date.now()
    return topic
  }, false)
}

interface PublicThinker {
  wikidataId: string
  description?: string
  aliases?: string[]
  canonicalName?: string
  portrait?: string
  source?: string
}

// Startup publishes several snapshots in succession. A new scan can reuse the
// outstanding request, but only the current workspace may apply its result.
const pendingPortraits = new Map<string, Promise<PublicThinker | undefined>>()
export function lookupThinker(name: string, wikidataId?: string): Promise<PublicThinker | undefined> {
  const body = JSON.stringify({name,wikidataId})
  const key = generation + ':' + body
  const pending = pendingPortraits.get(key)
  if (pending) return pending
  const request = fetch('/api/study/thinker-portrait', {
    method:'POST', headers:{'content-type':'application/json','x-wv-client':'reading'},
    body, signal:AbortSignal.timeout(12000)
  }).then(async response => {
    if (!response.ok) throw Error('Portrait lookup unavailable.')
    const result = await response.json()
    if (!result || !/^Q\d+$/.test(result.wikidataId) || (wikidataId && result.wikidataId !== wikidataId)) return
    return {...result, aliases:Array.isArray(result.aliases) ? result.aliases.slice(0,40) : []} as PublicThinker
  }).finally(() => pendingPortraits.delete(key))
  pendingPortraits.set(key,request)
  return request
}

function setPortrait(topic: ReadingTopic, portrait?: string, source?: string) {
  delete topic.portraitSource
  delete topic.portraitPage
  topic.skipPortraitLookup = !portrait
  if (portrait) topic.portrait = portrait
  else delete topic.portrait
  if (portrait && source) {
    if (source.startsWith('https://commons.wikimedia.org/wiki/File:')) topic.portraitSource = source
    else topic.portraitPage = source
  }
}

function applyPublicThinker(topic: ReadingTopic, match: PublicThinker) {
  // A delayed lookup must respect edits, hidden portraits and explicit CRM links.
  if (topic.profile?.crmId || topic.skipPortraitLookup || topic.portrait ||
      (topic.wikidataId && topic.wikidataId !== match.wikidataId)) return
  topic.wikidataId = match.wikidataId
  if (match.description) topic.publicDescription = match.description.slice(0,500)
  const aliases = [...topic.aliases ?? [],...match.aliases ?? [],match.canonicalName]
  topic.aliases = [...new Set(aliases)].filter((alias): alias is string =>
    typeof alias === 'string' && alias !== topic.name && !!alias.trim() && alias.length <= 160).slice(0,50)
  if (match.portrait && match.source) setPortrait(topic,match.portrait,match.source)
}

export async function saveThinker(name: string) {
  const clean = readingName(name)
  const requestedStore = getStore(), requestedReplacement = getWorldGeneration()
  let identity: PublicThinker | undefined
  if (!resolveThinker(clean, useReading.getState().topics) && !thinkerAliases(clean).length) {
    try {
      identity = await lookupThinker(clean)
    } catch { /* Manual creation remains available when public enrichment is offline. */ }
  }
  if (!isRepoReady() || getStore() !== requestedStore || getWorldGeneration() !== requestedReplacement) throw changed()
  return mutate(snapshot => {
    const publicMatches = identity ? snapshot.topics.filter(topic => topic.thinker && topic.wikidataId === identity!.wikidataId) : []
    if (publicMatches.length > 1) throw Error('Multiple profiles share this identity. Open the existing profile before adding this mention.')
    const existing = publicMatches[0] ?? resolveThinker(clean, snapshot.topics)
    if (!existing && snapshot.topics.filter(topic => topic.thinker && [topic.name,...topic.aliases ?? []].some(alias => thinkerNamesMatch(clean,alias))).length > 1) throw Error('This name matches multiple profiles. Choose the full name of the person you mean.')
    const topic = existing ?? resolveReadingTopic(snapshot, clean)
    if (identity) applyPublicThinker(topic,identity)
    topic.thinker = true
    topic.aliases = [...new Set([...(topic.aliases ?? []), ...thinkerAliases(name), name.trim()])].filter(alias => alias !== topic.name).slice(0, 50)
    return topic
  }, false)
}
export function saveProfileEntry(name: string, input: { body: string; attachments?: import('./types.ts').ProfileAttachment[]; mentions?: import('./types.ts').NoteMention[]; target?: string; edit?: {id:string; original:string; originalAssets?:string[]} }) {
  return mutate(snapshot => {
    const owner = resolveReadingTopic(snapshot, name)
    owner.thinker = true
    const body = input.body.trim()
    if (body.length > 16000) throw Error('Keep each entry within 16,000 characters.')
    const trimOffset = input.body.length - input.body.trimStart().length
    const mentions = (input.mentions ?? []).map(mention => {
      if (input.body.slice(mention.start,mention.end) !== mention.name) throw Error('A mention changed. Select the name again.')
      if (mention.crmId) return { name:mention.name, start:mention.start-trimOffset, end:mention.end-trimOffset, crmId:mention.crmId, targetId:'crm:'+mention.crmId }
      const target = snapshot.topics.find(t => t.id === mention.targetId) ?? resolveReadingTopic(snapshot,mention.name)
      target.thinker = true
      return {...mention,targetId:target.id,start:mention.start-trimOffset,end:mention.end-trimOffset}
    })
    if (input.edit) {
      const items = input.target === undefined ? owner.profileNotes : owner.connections
      const index = items?.findIndex(item => item.id === input.edit!.id) ?? -1
      if (!items || index < 0 || items[index].body !== input.edit.original) throw Error('This entry changed. Reopen it before saving.')
      if (input.edit.originalAssets && JSON.stringify(input.edit.originalAssets) !== JSON.stringify(owner.profileNotes?.find(n => n.id === input.edit!.id)?.attachments?.map(a => a.assetId) ?? [])) throw Error('Attachments changed. Reopen this note before saving.')
      if (body || input.attachments?.length) {
        items[index].body = body
        if(input.target === undefined) Object.assign(items[index],{mentions,...(input.attachments && {attachments:input.attachments})})
      }
      else items.splice(index,1)
    } else {
      if (!body && !input.attachments?.length) throw Error('Add text or a file before saving.')
      if (input.target === undefined) (owner.profileNotes ??= []).push({id:crypto.randomUUID(),body,mentions,attachments:input.attachments})
      else {
        const target = resolveReadingTopic(snapshot,input.target)
        if (target.id === owner.id) throw Error('Choose a different person.')
        target.thinker = true
        ;(owner.connections ??= []).push({id:crypto.randomUUID(),targetId:target.id,body})
      }
    }
    owner.updatedAt = Date.now()
  })
}

export function restoreOfflinePortrait(id:string) {
  return mutate(snapshot=>{
    const topic=topicOf(snapshot,id)
    delete topic.portrait
    delete topic.portraitSource
    delete topic.portraitPage
    delete topic.skipPortraitLookup
  },false)
}
export function saveThinkerPortrait(name: string, portrait?: string, source?: string, publicProfile?: PublicThinker) {
  return mutate(snapshot => {
    const topic = resolveReadingTopic(snapshot, name)
    topic.thinker = true
    if (publicProfile) applyPublicThinker(topic,{...publicProfile,portrait,source})
    else if (!source || !(topic.portrait || topic.skipPortraitLookup || topic.profile?.crmId)) setPortrait(topic,portrait,source)
  },false)
}
export function createTopic(name: string) {
  return mutate(snapshot => resolveReadingTopic(snapshot, name))
}
export function linkHighlightedTerm(input: HighlightInput) {
  return mutate((snapshot, corpus) => {
    sourceOf(corpus, input.sourceId)
    const highlight = applyReadingHighlight(snapshot, input, corpus.versions)
    if (highlight.topicId) return topicOf(snapshot, highlight.topicId)
    const topic = resolveReadingTopic(snapshot, input.quote)
    highlight.topicId = topic.id
    highlight.updatedAt = Math.max(Date.now(), highlight.createdAt)
    const topics = snapshot.items.find(item => item.sourceId === input.sourceId)?.topicIds ?? []
    if (!topics.includes(topic.id)) applyReadingItem(snapshot, input.sourceId, { topicIds: [...topics, topic.id] })
    return topic
  })
}
export function updateTopic(id: string, patch: string | { name: string; aliases?: string[] }) {
  return mutate(snapshot => {
    const item = topicOf(snapshot, id), name = readingName(typeof patch === 'string' ? patch : patch.name)
    const values = typeof patch === 'string' || patch.aliases === undefined ? item.aliases ?? [] : patch.aliases
    const aliases = [...new Map(values.map(value => { const label = readingName(value); return [normalized(label), label] })).values()].filter(label => normalized(label) !== normalized(name))
    if (aliases.length > 50) throw new Error('A concept can have up to 50 aliases.')
    const terms = [name, ...aliases].map(normalized)
    if (snapshot.topics.some(topic => topic.id !== id && topicTerms(topic).some(term => terms.includes(term)))) throw new Error('Another topic already uses this name or alias.')
    Object.assign(item, { name, aliases, updatedAt: Date.now() })
    return item
  })
}
export function assignTopics(sourceId: string, topicIds: string[]) { return updateReadingItem(sourceId, { topicIds: [...new Set(topicIds)] }) }
export function connectReading(input: { from: ReadingEndpoint; to: ReadingEndpoint; relation: ReadingRelation }) {
  return mutate((snapshot, corpus) => {
    for (const end of [input.from, input.to]) { if (end.kind === 'source') sourceOf(corpus, end.id, true); else if (end.kind === 'topic') topicOf(snapshot, end.id); else throw new Error('Choose a retained source or saved topic.') }
    if (input.from.kind === input.to.kind && input.from.id === input.to.id) throw new Error('Choose two different items to connect.')
    if (!['related', 'supports', 'contradicts', 'builds-on'].includes(input.relation)) throw new Error('Choose a supported connection relation.')
    const same = (a: ReadingEndpoint, b: ReadingEndpoint) => a.kind === b.kind && a.id === b.id
    const existing = snapshot.connections.find((entry) => entry.relation === input.relation && (same(entry.from, input.from) && same(entry.to, input.to) || input.relation === 'related' && same(entry.from, input.to) && same(entry.to, input.from)))
    if (existing) return existing
    const connection: ReadingConnection = { id: crypto.randomUUID(), ...structuredClone(input), createdAt: Date.now() }
    snapshot.connections.push(connection); return connection
  })
}
export function disconnectReading(id: string): Promise<void> { return mutate((snapshot) => { snapshot.connections = snapshot.connections.filter((entry) => entry.id !== id) }) }

/** Move and reorder one file atomically, rejecting stale folder memberships. */
export function arrangeLibraryFiles(movingId: string, folderId: string | null, orderedIds: string[]) {
  return mutate((snapshot, corpus) => {
    if (!orderedIds.includes(movingId) || new Set(orderedIds).size !== orderedIds.length || orderedIds.length > 5000) throw new Error('Refresh the folder before arranging these files.')
    if (folderId) folderOf(snapshot, folderId)
    for (const id of orderedIds) {
      if (id.startsWith('writing:')) { if (!useWriting.getState().docs.some(doc => 'writing:' + doc.id === id && !doc.archivedAt)) throw new Error('This file is unavailable.') }
      else if (id.startsWith('book:')) { if (!useBookshelf.getState().books.some(book => 'book:' + book.id === id && !book.archivedAt)) throw new Error('This book is unavailable.') }
      else sourceOf(corpus, id)
      if (id !== movingId && (snapshot.items.find(item => item.sourceId === id)?.folderId ?? null) !== folderId) throw new Error('A file moved elsewhere. Refresh this folder and try again.')
    }
    return orderedIds.map((id, order) => applyReadingItem(snapshot, id, { folderId, order }))
  })
}

// A research link belongs to the source. Linking must never rewrite an open
// editor's content or advance its optimistic-concurrency revision.
export function linkReadingDraft(sourceId: string, draftId: string, add: boolean) {
  return mutate((snapshot, corpus) => {
    sourceOf(corpus, sourceId, true)
    if (add && !useWriting.getState().docs.some(doc => doc.id === draftId && !doc.archivedAt)) {
      throw new Error('This draft is no longer available.')
    }
    const ids = new Set(snapshot.items.find(item => item.sourceId === sourceId)?.researchDraftIds)
    if (add) ids.add(draftId)
    else ids.delete(draftId)
    return applyReadingItem(snapshot, sourceId, { researchDraftIds: [...ids] })
  })
}
