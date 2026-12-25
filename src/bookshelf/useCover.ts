import { useEffect, useState } from 'react'
import { getStore, getWorldGeneration, isRepoReady, subscribeRepo, useRepoStatus } from '../data/repo.ts'
import { readBookshelfOriginal } from './media.ts'
import type { WorldStore } from '../data/WorldStore.ts'

// Reuse verified, content-addressed thumbnails between the shelf, search and
// detail views. Never cache object URLs or use previews for a backup/export.
type PreviewCache = { generation: number; bytes: number; images: Map<string, Blob>; pending: Map<string, Promise<Blob>> }
const previews = new WeakMap<WorldStore, PreviewCache>()
const previewLimit = 16 * 1024 * 1024
export function coverPreview(id: string, store: WorldStore, generation: number): Promise<Blob> {
  let cache = previews.get(store)
  if (!cache || cache.generation !== generation) {
    cache = { generation, bytes: 0, images: new Map(), pending: new Map() }
    previews.set(store, cache)
  }
  const hit = cache.images.get(id)
  if (hit) {
    cache.images.delete(id)
    cache.images.set(id, hit)
    return Promise.resolve(hit)
  }
  const pending = cache.pending.get(id)
  if (pending) return pending
  const request = readBookshelfOriginal(id, { store, generation }).then(({ blob }) => {
    if (blob.size <= previewLimit && previews.get(store) === cache) {
      cache.images.set(id, blob)
      cache.bytes += blob.size
      while (cache.bytes > previewLimit || cache.images.size > 96) {
        const oldest = cache.images.keys().next().value!
        cache.bytes -= cache.images.get(oldest)!.size
        cache.images.delete(oldest)
      }
    }
    return blob
  }).finally(() => cache.pending.delete(id))
  cache.pending.set(id, request)
  return request
}

export function useBookshelfCover(id: string | null) {
  const ready = useRepoStatus((state) => state.ready), [epoch, setEpoch] = useState(0), [error, setError] = useState('')
  const [result, setResult] = useState<{ id: string; url: string; store: ReturnType<typeof getStore>; generation: number } | null>(null)
  useEffect(() => subscribeRepo((change) => { if (change.type === 'wipe' || change.type === 'import') setEpoch((value) => value + 1) }), [])
  useEffect(() => {
    let alive = true, url: string | null = null; setResult(null); setError('')
    if (!id || !ready || !isRepoReady()) return
    const store = getStore(), generation = getWorldGeneration()
    void coverPreview(id, store, generation).then(blob => {
      if (!alive || !isRepoReady() || getStore() !== store || getWorldGeneration() !== generation) return
      url = URL.createObjectURL(blob)
      setResult({ id, url, store, generation })
    }).catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)) })
    return () => { alive = false; if (url) URL.revokeObjectURL(url) }
  }, [id, ready, epoch])
  return { url: result && result.id === id && isRepoReady() && result.store === getStore() && result.generation === getWorldGeneration() ? result.url : null, error }
}
