import { useEffect, useRef, useState } from 'react'
import { FilePdf } from '@phosphor-icons/react'
import { getStore, getWorldGeneration, isRepoReady } from '../data/repo.ts'
import type { SourceVersion } from '../knowledge/types.ts'
import { readPdfOriginal } from './pdfModel.ts'
import './pdf.css'

// The cover is derived from the retained bytes. Never copy a preview into the
// original, or replace a custom cover. Serialize rendering to bound PDF memory.
let queue = Promise.resolve()
const thumbnails = new WeakMap<ReturnType<typeof getStore>, Map<string, string>>()
async function renderCover(version: SourceVersion, current: () => boolean) {
  const store = getStore(), key = getWorldGeneration() + ':' + version.originalBlobId
  const cache = thumbnails.get(store) ?? new Map<string, string>()
  thumbnails.set(store, cache)
  const saved = cache.get(key)
  if (saved) return saved
  const [data, lib, worker, assets] = await Promise.all([
    readPdfOriginal(version, store), import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'), import('./pdfAssets.ts'),
  ])
  if (!current()) return
  lib.GlobalWorkerOptions.workerSrc = worker.default
  const task = lib.getDocument({ data, useWorkerFetch: false, BinaryDataFactory: assets.LocalPdfDataFactory,
    enableXfa: false, useSystemFonts: true, maxImageSize: 32_000_000 })
  try {
    const page = await (await task.promise).getPage(1)
    if (!current()) return
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(480 / base.width, 720 / base.height) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    await page.render({ canvas, viewport }).promise
    const image = canvas.toDataURL('image/jpeg', .9)
    if (cache.size >= 64) cache.delete(cache.keys().next().value!)
    cache.set(key, image)
    return image
  } finally { await task.destroy() }
}

export function PdfCover({ version }: { version: SourceVersion }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [preview, setPreview] = useState<{ key: string; image?: string }>()
  const generation = getWorldGeneration()
  const key = generation + ':' + version.originalBlobId
  useEffect(() => {
    if (!isRepoReady() || version.originalPurged) return
    const store = getStore()
    let active = true
    const current = () => active && isRepoReady() && getStore() === store && getWorldGeneration() === generation
    const start = () => {
      queue = queue.then(async () => {
        if (!current()) return
        const image = await renderCover(version, current)
        if (current()) setPreview({ key, image })
      }).catch(() => { if (current()) setPreview({ key }) })
    }
    if (typeof IntersectionObserver === 'undefined') { start(); return () => { active = false } }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); start() }
    }, { rootMargin: '240px' })
    observer.observe(ref.current!)
    return () => { active = false; observer.disconnect() }
  }, [generation, key, version])
  const result = !version.originalPurged && preview?.key === key ? preview : null
  return <span ref={ref} className="pdf-cover">
    {result?.image ? <img src={result.image} alt="First page of PDF" draggable={false} /> :
      <><FilePdf size={30} /><small>{result || version.originalPurged ? 'Preview unavailable' : 'PDF'}</small></>}
  </span>
}
