import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, FilePdf, MagnifyingGlassMinus, MagnifyingGlassPlus } from '@phosphor-icons/react'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask, TextLayer } from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { SourceVersion } from '../knowledge/types.ts'
import { getStore, getWorldGeneration, isRepoReady } from '../data/repo.ts'
import { rememberReaderPosition, useWorkspace } from '../workspace/state.ts'
import type { ReadingPdfHighlight } from './types.ts'
import { LocalPdfDataFactory } from './pdfAssets.ts'
import { pdfSelection, readPdfOriginal, type PdfSelection } from './pdfModel.ts'
import './pdf.css'

interface PdfReaderProps { version: SourceVersion; onDownloadOriginal?: () => void; downloading?: boolean; highlights: ReadingPdfHighlight[]; onSelect: (selection: PdfSelection) => void; onHighlight: (id: string) => void; locateId?: string | null; locateRequest?: number; onProgress?: (value: { fraction: number; position: number }) => void }
const failureText = (error: unknown) => error instanceof Error ? error.message : String(error)
function linkedPdfPage(version: SourceVersion): number | null {
  const params = new URLSearchParams(location.hash.split('?')[1])
  if (!location.hash.startsWith('#/library') || params.get('source') !== version.sourceId) return null
  const pageVersion = params.get('version') ?? history.state?.pdfPageVersion
  const requested = Number(params.get('page'))
  return (!pageVersion || pageVersion === version.id) && Number.isSafeInteger(requested) && requested >= 1 ? requested : null
}

export default function PdfReader({ version, onDownloadOriginal, downloading, highlights, onSelect, onHighlight, locateId, locateRequest, onProgress }: PdfReaderProps) {
  const [loaded, setLoaded] = useState<{ version: SourceVersion; document: PDFDocumentProxy } | null>(null)
  const pdf = loaded?.version === version ? loaded.document : null
  const positionKey = 'pdf-page:' + version.id
  const [error, setError] = useState(''), [page, setPage] = useState(1), [zoom, setZoom] = useState<number | 'fit'>('fit')
  const container = useRef<HTMLDivElement>(null), [width, setWidth] = useState(640)
  useLayoutEffect(() => { const element = container.current; if (!element) return; const measure = () => setWidth(Math.max(200, element.clientWidth - 26)); measure(); if (typeof ResizeObserver === 'undefined') return; const observer = new ResizeObserver(measure); observer.observe(element); return () => observer.disconnect() }, [])
  useEffect(() => {
    let active = true, loading: ReturnType<typeof import('pdfjs-dist')['getDocument']> | undefined
    const store = getStore(), generation = getWorldGeneration(), current = () => active && isRepoReady() && getStore() === store && getWorldGeneration() === generation
    setLoaded(null)
    setError('')
    const remembered = useWorkspace.getState().readerPositions[positionKey]
    setPage(linkedPdfPage(version) ?? (Number.isSafeInteger(remembered) && remembered >= 1 ? remembered : 1))
    void (async () => { const [bytes, library] = await Promise.all([readPdfOriginal(version, store), import('pdfjs-dist')]); if (!current()) return; library.GlobalWorkerOptions.workerSrc = pdfWorkerUrl; loading = library.getDocument({ data: bytes, useWorkerFetch: false, BinaryDataFactory: LocalPdfDataFactory, enableXfa: false, useSystemFonts: true, maxImageSize: 32_000_000, stopAtErrors: true }); const document = await loading.promise; if (!current()) return; if (document.numPages > 5000) throw new Error('This PDF has more than 5,000 pages. Use Extracted text or download its retained original.'); setLoaded({ version, document }) })().catch((cause: unknown) => { if (current()) setError(failureText(cause)) })
    return () => { active = false; void loading?.destroy().catch(() => {}) }
  }, [version, positionKey])
  const locatePage = highlights.find((entry) => entry.id === locateId)?.page
  useEffect(() => { if (locatePage && pdf && locatePage <= pdf.numPages) setPage(locatePage) }, [locatePage, locateId, locateRequest, pdf])
  const selectedPage = Math.min(page, pdf?.numPages ?? 1)
  useEffect(() => {
    // Internal paging writes with replaceState (no hashchange). Only a real route
    // navigation may replay its page query. Re-reading that query during a render
    // would let the previous page override a newly requested highlight location.
    const navigate = () => {
      const requested = linkedPdfPage(version)
      if (requested && pdf && requested <= pdf.numPages) setPage(requested)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [pdf, version])
  useEffect(() => {
    if (!pdf) return
    if (useWorkspace.getState().readerPositions[positionKey] !== selectedPage) rememberReaderPosition(positionKey, selectedPage)
    const params = new URLSearchParams(location.hash.split('?')[1])
    if (!location.hash.startsWith('#/library') || (params.has('source') && params.get('source') !== version.sourceId)) return
    if (params.has('version')) params.set('version', version.id)
    params.set('page', String(selectedPage))
    history.replaceState({ ...history.state, pdfPageVersion: version.id }, '', `${location.hash.split('?')[0]}?${params}`)
  }, [pdf, selectedPage, positionKey, version.id, version.sourceId])
  const downloadOriginal = !version.originalPurged && onDownloadOriginal && (
    <button type="button" className="knowledge-text-button" disabled={downloading} onClick={onDownloadOriginal}>
      {downloading ? 'Preparing original…' : 'Download original PDF'}
    </button>
  )
  return <section ref={container} className="pdf-reader" aria-label="Original PDF reader"><div className="pdf-reader-toolbar"><FilePdf size={18} /><button className="knowledge-icon-button" type="button" aria-label="Previous PDF page" disabled={!pdf || selectedPage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ArrowLeft size={16} /></button><label><span className="knowledge-sr-only">PDF page</span><input aria-label="PDF page" type="number" inputMode="numeric" min={1} max={pdf?.numPages ?? 1} value={selectedPage} disabled={!pdf} onChange={(event) => { const next = Number(event.target.value); if (Number.isSafeInteger(next) && next >= 1 && next <= (pdf?.numPages ?? 1)) setPage(next) }} /></label><span>of {pdf?.numPages ?? '…'}</span><button className="knowledge-icon-button" type="button" aria-label="Next PDF page" disabled={!pdf || selectedPage >= pdf.numPages} onClick={() => setPage((value) => Math.min(pdf?.numPages ?? 1, value + 1))}><ArrowRight size={16} /></button><span className="pdf-toolbar-spacer" /><button className="knowledge-icon-button" type="button" aria-label="Zoom out PDF" disabled={!pdf} onClick={() => setZoom((value) => Math.max(.5, (value === 'fit' ? 1 : value) - .25))}><MagnifyingGlassMinus size={16} /></button><select aria-label="PDF zoom" value={zoom} onChange={(event) => setZoom(event.target.value === 'fit' ? 'fit' : Number(event.target.value))}><option value="fit">Fit width</option>{[.5, .75, 1, 1.25, 1.5, 2, 2.5, 3].map((value) => <option key={value} value={value}>{Math.round(value * 100)}%</option>)}</select><button className="knowledge-icon-button" type="button" aria-label="Zoom in PDF" disabled={!pdf} onClick={() => setZoom((value) => Math.min(3, (value === 'fit' ? 1 : value) + .25))}><MagnifyingGlassPlus size={16} /></button></div>{error ? <div className="pdf-reader-message" role="alert"><FilePdf size={26} /><p>{error}</p><p>Choose Extracted text above to keep reading.</p>{downloadOriginal}</div> : pdf ? <PdfPage key={`${version.id}:${selectedPage}:${zoom}:${width}`} pdf={pdf} downloadOriginal={downloadOriginal} pageNumber={selectedPage} width={width} zoom={zoom} highlights={highlights.filter((entry) => entry.page === selectedPage)} onSelect={onSelect} onHighlight={onHighlight} locateId={locateId} locateRequest={locateRequest} onPageProgress={(fraction) => onProgress?.({ fraction: (selectedPage - 1 + fraction) / pdf.numPages, position: selectedPage })} /> : <div className="pdf-reader-message" role="status">Opening the retained PDF…</div>}<p className="pdf-reader-caption">Original page {selectedPage}. Text selection and highlights stay anchored to this exact PDF version. Scanned pages require a text layer; no cloud OCR runs.</p></section>
}

function PdfPage({ pdf, downloadOriginal, pageNumber, width, zoom, highlights, onSelect, onHighlight, locateId, locateRequest, onPageProgress }: { pdf: PDFDocumentProxy; downloadOriginal: ReactNode; pageNumber: number; width: number; zoom: number | 'fit'; highlights: ReadingPdfHighlight[]; onSelect: (selection: PdfSelection) => void; onHighlight: (id: string) => void; locateId?: string | null; locateRequest?: number; onPageProgress: (fraction: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), layer = useRef<HTMLDivElement>(null), pageRef = useRef<HTMLDivElement>(null), scroller = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width, height: width * 1.414, scale: 1 }), [error, setError] = useState(''), [ready, setReady] = useState(false), [hasText, setHasText] = useState(true)
  useEffect(() => {
    let active = true, render: RenderTask | undefined, textLayer: TextLayer | undefined, page: PDFPageProxy | undefined
    void (async () => { page = await pdf.getPage(pageNumber); if (!active || !canvas.current || !layer.current) return; const base = page.getViewport({ scale: 1 }), scale = zoom === 'fit' ? width / base.width : zoom, viewport = page.getViewport({ scale }); if (viewport.width * viewport.height > 24_000_000) throw new Error('This page is too large at this zoom. Choose Fit width or a smaller zoom.'); setSize({ width: viewport.width, height: viewport.height, scale }); const ratio = Math.min(window.devicePixelRatio || 1, 2); canvas.current.width = Math.ceil(viewport.width * ratio); canvas.current.height = Math.ceil(viewport.height * ratio); render = page.render({ canvas: canvas.current, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] }); const content = await page.getTextContent(); if (!active || !layer.current) return; setHasText(content.items.some((entry) => 'str' in entry && entry.str.trim())); const library = await import('pdfjs-dist'); if (!active || !layer.current) return; textLayer = new library.TextLayer({ textContentSource: content, container: layer.current, viewport }); await Promise.all([render.promise, textLayer.render()]); if (active) setReady(true) })().catch((cause: unknown) => { if (active) setError(failureText(cause)) })
    return () => { active = false; render?.cancel(); textLayer?.cancel(); page?.cleanup() }
  }, [pdf, pageNumber, width, zoom])
  useEffect(() => { if (!ready || !locateId) return; pageRef.current?.querySelector<HTMLElement>(`[data-pdf-highlight="${CSS.escape(locateId)}"]`)?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }) }, [ready, locateId, locateRequest])
  const select = () => { if (!ready || !pageRef.current) return; const selected = pdfSelection(pageRef.current, pageNumber, window.getSelection()); if (selected) onSelect(selected) }
  const progress = () => { const element = scroller.current; if (ready && element?.scrollHeight) onPageProgress(Math.min(1, (element.scrollTop + element.clientHeight) / element.scrollHeight)) }
  useEffect(progress, [ready, onPageProgress])
  return <><div className="pdf-page-scroll" ref={scroller} onScroll={progress}><div ref={pageRef} className={`pdf-page ${ready ? 'is-ready' : ''}`} style={{ width: size.width, height: size.height, '--total-scale-factor': size.scale } as CSSProperties} onMouseUp={select} onTouchEnd={select} onKeyUp={select} onClick={(event) => { if (!pageRef.current || !window.getSelection()?.isCollapsed) return; const bounds = pageRef.current.getBoundingClientRect(), x = (event.clientX - bounds.left) / bounds.width, y = (event.clientY - bounds.top) / bounds.height, hit = highlights.find((entry) => entry.rects.some((rect) => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height)); if (hit) onHighlight(hit.id) }} aria-label={`PDF page ${pageNumber}`}><canvas ref={canvas} style={{ width: size.width, height: size.height }} aria-label={`Original appearance of PDF page ${pageNumber}`} /><div ref={layer} className="textLayer" aria-label={`Selectable text on PDF page ${pageNumber}`} />{highlights.flatMap((entry) => entry.rects.map((rect, index) => <button key={`${entry.id}:${index}`} type="button" data-pdf-highlight={entry.id} tabIndex={index ? -1 : 0} aria-label={`Page ${pageNumber} highlight: ${entry.quote.slice(0, 100)}`} className={`pdf-page-highlight pdf-page-highlight--${entry.color} ${locateId === entry.id ? 'is-located' : ''}`} style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }} onClick={() => onHighlight(entry.id)} />))}{!ready && !error && <span className="pdf-page-loading" role="status">Rendering page {pageNumber}…</span>}</div></div>{error && <div className="pdf-reader-message" role="alert"><p>{error}</p>{downloadOriginal}</div>}{ready && !hasText && <p className="pdf-reader-caption">This page is an image without selectable text. You can still keep a note beside the original.</p>}</>
}
