import { useCallback, useEffect, useRef, useState } from 'react'
import { getStore, getWorldGeneration, isRepoReady } from '../data/repo.ts'
import { createWritingDocument, updateWritingDocument } from './store.ts'
import { writingPublicationValue } from './model.ts'
import type { WritingDocument, WritingDocumentPatch } from './types.ts'

const value = (document: WritingDocument) => JSON.stringify(writingPublicationValue(document))
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

interface DraftRecovery {
  initial?: WritingDocument
  checkpoint: (draft: WritingDocument, baseline: WritingDocument | null, inFlight: WritingDocument | null) => boolean
}

/** A pending save may advance its baseline, but can never erase a more recent edit. */
export function useWritingDraft(document: WritingDocument, createOnEdit = false, onCommitted?: (saved:WritingDocument) => void, recovery?: DraftRecovery) {
  const initial = recovery?.initial
  const [draft, setDraft] = useState(initial ?? document), [status, setStatus] = useState<'saved' | 'dirty' | 'saving' | 'error'>(initial ? 'dirty' : 'saved'), [error, setError] = useState('')
  const local = useRef(initial ?? document), baseline = useRef(document), epoch = useRef(initial ? 1 : 0), savedEpoch = useRef(0)
  const journal = useRef(recovery?.checkpoint)
  const journaled = useRef(!!initial), inFlight = useRef<WritingDocument | null>(null)
  const pending = useRef<Promise<void> | null>(null), failed = useRef(false), mounted = useRef(true)
  const needsCreation = useRef(createOnEdit)
  const lastError = useRef('')
  const scope = useRef({ store: getStore(), generation: getWorldGeneration() })
  const current = useCallback(() => isRepoReady() && getStore() === scope.current.store && getWorldGeneration() === scope.current.generation, [])
  const flush = useCallback(async (drain = true): Promise<void> => {
    if (!current()) throw new Error('The workspace changed. Reopen this document before saving.')
    if (pending.current) { await pending.current; if (epoch.current !== savedEpoch.current) return flush(); return }
    if (epoch.current === savedEpoch.current) return
    const submitted = local.current, version = epoch.current, expectedUpdatedAt = baseline.current.updatedAt
    if (needsCreation.current && !submitted.title.trim() && !submitted.content.content?.some(node => node.type !== 'paragraph' || node.content?.length) && !submitted.subtitle.trim() && !submitted.byline.trim()) {
      savedEpoch.current = version
      onCommitted?.(submitted)
      if (mounted.current) setStatus('saved')
      return
    }
    if (mounted.current) { setStatus('saving'); setError('') }
    const fields = writingPublicationValue(submitted)
    inFlight.current = submitted
    const write = needsCreation.current ? createWritingDocument({ ...fields, ...(submitted.basedOnSourceId ? { basedOnSourceId: submitted.basedOnSourceId } : {}) }, submitted.id) : updateWritingDocument(submitted.id, fields, { expectedUpdatedAt })
    const action = write.then((saved) => {
      if (!current()) return
      needsCreation.current = false
      baseline.current = saved; savedEpoch.current = version; failed.current = false; lastError.current = ''
      if (epoch.current === version) {
        onCommitted?.(saved); local.current = saved
        if (mounted.current) { setDraft(saved); setStatus('saved') }
      } else {
        if (journal.current) journaled.current = journal.current(local.current, saved, null)
        if (mounted.current) setStatus('dirty')
      }
    }).catch((cause: unknown) => {
      failed.current = true
      lastError.current = message(cause)
      if (mounted.current && current()) { setStatus('error'); setError(message(cause)) }
      throw cause
    }).finally(() => { pending.current = null; inFlight.current = null })
    pending.current = action
    await action
    if (drain && journal.current && current() && epoch.current !== savedEpoch.current) await flush()
  }, [current,onCommitted])
  const update = useCallback((input: WritingDocumentPatch | ((previous: WritingDocument) => WritingDocumentPatch)) => {
    const previous = local.current
    const patch = typeof input === 'function' ? input(previous) : input
    const next: WritingDocument = { ...previous, ...patch, appearance: { ...previous.appearance, ...patch.appearance } }
    // Comparing publication values serializes the entire document twice per key.
    // The store still checks semantic equality before creating a revision.
    if (Object.keys(patch).every(key => key === 'appearance'
      ? Object.entries(patch.appearance ?? {}).every(([name, value]) => previous.appearance[name as keyof typeof previous.appearance] === value)
      : previous[key as keyof WritingDocumentPatch] === next[key as keyof WritingDocumentPatch])) return
    if (journal.current) journaled.current = journal.current(next, needsCreation.current ? null : baseline.current, inFlight.current)
    local.current = next; epoch.current++
    setDraft(next); setStatus(failed.current ? 'error' : 'dirty')
  }, [])
  useEffect(() => {
    if (document.updatedAt === baseline.current.updatedAt) {
      const publication = (value: WritingDocument) => JSON.stringify([value.sourceId, value.publishedFingerprint, value.publishedUpdatedAt, value.lastPublishedAt])
      if (publication(document) !== publication(baseline.current)) {
        baseline.current = document
        local.current = { ...document, ...writingPublicationValue(local.current) }
        setDraft(local.current)
      }
      return
    }
    if (inFlight.current && value(document) === value(inFlight.current)) return
    if (epoch.current === savedEpoch.current || value(document) === value(local.current)) {
      baseline.current = document; local.current = document; savedEpoch.current = epoch.current; failed.current = false; lastError.current = ''
      setDraft(document); setStatus('saved'); setError('')
    } else if (value(document) === value(baseline.current)) {
      // Publication metadata can change without replacing the editable wording.
      baseline.current = document
      local.current = { ...document, ...writingPublicationValue(local.current) }
      setDraft(local.current)
    } else { failed.current = true; lastError.current = 'A newer saved version is available. Your edits are still here; save a copy or reload the saved version.'; setStatus('error'); setError(lastError.current) }
  }, [document])
  useEffect(() => {
    if (status !== 'dirty' || failed.current) return
    // Journal every keystroke, but leave database I/O for a pause in typing.
    const timer = setTimeout(() => { void flush(false).catch(() => {}) }, 650)
    return () => clearTimeout(timer)
  }, [draft, status, flush])
  useEffect(() => {
    mounted.current = true
    setDraft(local.current)
    setStatus(failed.current ? 'error' : pending.current ? 'saving' : epoch.current !== savedEpoch.current ? 'dirty' : 'saved')
    setError(lastError.current)
    const visibility = () => { if (globalThis.document.visibilityState === 'hidden') void flush().catch(() => {}) }
    const unload = (event: BeforeUnloadEvent) => { if (epoch.current === savedEpoch.current && !pending.current) return
      void flush().catch(() => {})
      if (!journaled.current) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', unload)
    globalThis.document.addEventListener('visibilitychange', visibility)
    return () => { mounted.current = false; window.removeEventListener('beforeunload', unload); globalThis.document.removeEventListener('visibilitychange', visibility); void flush().catch(() => {}) }
  }, [flush])
  function reload(saved: WritingDocument) { local.current = saved; baseline.current = saved; epoch.current++; savedEpoch.current = epoch.current; failed.current = false; lastError.current = ''; setDraft(saved); setStatus('saved'); setError('') }
  return { draft, update, flush, status, error, reload }
}
