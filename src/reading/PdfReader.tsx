import { useCallback, useEffect, useEffectEvent, type RefObject, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ArrowsIn, ArrowsOut, ArrowLeft, ArrowRight, FilePdf, MagnifyingGlass, MagnifyingGlassMinus, MagnifyingGlassPlus } from '@phosphor-icons/react'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask, TextLayer } from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { SourceVersion } from '../knowledge/types.ts'
import { getStore, getWorldGeneration, isRepoReady } from '../data/repo.ts'
import { rememberReaderPosition, useWorkspace } from '../workspace/state.ts'
import type { ReadingPdfHighlight } from './types.ts'
import { LocalPdfDataFactory } from './pdfAssets.ts'
import { scrollWithinReader } from './readerScroll.ts'
import { matchingPdfPages, pdfSearchKey, pdfSelection, readPdfOriginal, type PdfSelection } from './pdfModel.ts'
import './pdf.css'

type Zoom = number | 'fit' | 'page'
type Dimensions = { width: number; height: number }
type Pane = RefObject<HTMLDivElement | null>
function scaleFor(size: Dimensions, zoom: Zoom, width: number, height: number) {
  if (typeof zoom === 'number') return zoom
  return Math.min(width / size.width, zoom === 'page' ? height / size.height : Infinity)
}

interface PdfReaderProps { scrollRef?: Pane; version: SourceVersion; onDownloadOriginal?: () => void; downloading?: boolean; highlights: ReadingPdfHighlight[]; onSelect: (selection: PdfSelection) => void; onHighlight: (id: string) => void; locateId?: string | null; locateRequest?: number; onProgress?: (value: { fraction: number; position: number }) => void }
const failureText = (error: unknown) => error instanceof Error ? error.message : String(error)
function linkedPdfPage(version: SourceVersion): number | null {
  const params = new URLSearchParams(location.hash.split('?')[1])
  if (!location.hash.startsWith('#/library') || params.get('source') !== version.sourceId) return null
  const pageVersion = params.get('version') ?? history.state?.pdfPageVersion
  const requested = Number(params.get('page'))
  return (!pageVersion || pageVersion === version.id) && Number.isSafeInteger(requested) && requested >= 1 ? requested : null
}

export default function PdfReader({ scrollRef, version, onDownloadOriginal, downloading, highlights, onSelect, onHighlight, locateId, locateRequest, onProgress }: PdfReaderProps) {
  const [loaded, setLoaded] = useState<{ version: SourceVersion; document: PDFDocumentProxy } | null>(null)
  const pdf = loaded?.version === version ? loaded.document : null
  const positionKey = 'pdf-page:' + version.id
  const [error, setError] = useState(''), [page, setPage] = useState(1), [zoom, setZoom] = useState<Zoom>('fit')
  const [paper, setPaper] = useState(() => {
    try { return localStorage.getItem('worldview.pdf.paper') || 'white' } catch { return 'white' }
  })
  const [finding, setFinding] = useState(false), [term, setTerm] = useState('')
  const container = useRef<HTMLDivElement>(null), toolbar = useRef<HTMLDivElement>(null)
  const pane = scrollRef ?? container
  const [expanded, setExpanded] = useState(false)
  const [showNotes, setShowNotes] = useState(() => {
    const route = new URLSearchParams(location.hash.split('?')[1])
    return route.get('source') === version.sourceId && route.has('note')
  })
  const [viewport, setViewport] = useState({ width: 640, height: 800 })
  const [jump, setJump] = useState<{ page: number; reason?: 'search' | 'annotation' } | null>(null)
  const goTo = useCallback((next: number, reason?: 'search' | 'annotation') => {
    setPage(next)
    setJump({ page: next, reason })
  }, [])
  useEffect(() => {
    if (!expanded && !showNotes) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return
      event.preventDefault()
      if (showNotes) setShowNotes(false)
      else setExpanded(false)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [expanded, showNotes])
  useLayoutEffect(() => {
    const element = container.current, scroll = pane.current, bar = toolbar.current
    if (!element || !scroll || !bar) return
    const measure = () => {
      element.closest<HTMLElement>('.reading-pdf')?.style.setProperty('--pdf-bar-height', bar.offsetHeight + 'px')
      const width = Math.max(180, element.clientWidth - 26)
      const height = Math.max(120, scroll.clientHeight - bar.offsetHeight - 26)
      setViewport(old => old.width === width && old.height === height ? old : { width, height })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element); observer.observe(scroll); observer.observe(bar)
    return () => observer.disconnect()
  }, [pane, expanded])
  useEffect(() => {
    let active = true, loading: ReturnType<typeof import('pdfjs-dist')['getDocument']> | undefined
    const store = getStore(), generation = getWorldGeneration(), current = () => active && isRepoReady() && getStore() === store && getWorldGeneration() === generation
    setLoaded(null)
    setError('')
    const remembered = useWorkspace.getState().readerPositions[positionKey]
    setJump(null)
    setPage(linkedPdfPage(version) ?? (Number.isSafeInteger(remembered) && remembered >= 1 ? remembered : 1))
    void (async () => { const [bytes, library] = await Promise.all([readPdfOriginal(version, store), import('pdfjs-dist')]); if (!current()) return; library.GlobalWorkerOptions.workerSrc = pdfWorkerUrl; loading = library.getDocument({ data: bytes, useWorkerFetch: false, BinaryDataFactory: LocalPdfDataFactory, enableXfa: false, useSystemFonts: true, maxImageSize: 32_000_000, stopAtErrors: false }); const document = await loading.promise; if (!current()) return; if (document.numPages > 5000) throw new Error('This PDF has more than 5,000 pages. Use Extracted text or download its retained original.'); setLoaded({ version, document }) })().catch((cause: unknown) => { if (current()) setError(failureText(cause)) })
    return () => { active = false; void loading?.destroy().catch(() => {}) }
  }, [version, positionKey])
  const locatePage = highlights.find((entry) => entry.id === locateId)?.page
  useEffect(() => { if (locatePage && pdf && locatePage <= pdf.numPages) goTo(locatePage, 'annotation') }, [locatePage, locateId, locateRequest, pdf, goTo])
  const selectedPage = Math.min(page, pdf?.numPages ?? 1)
  useEffect(() => {
    // Internal paging writes with replaceState (no hashchange). Only a real route
    // navigation may replay its page query. Re-reading that query during a render
    // would let the previous page override a newly requested highlight location.
    const navigate = () => {
      const requested = linkedPdfPage(version)
      if (requested && pdf && requested <= pdf.numPages) goTo(requested)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [pdf, version, goTo])
  useEffect(() => {
    if (!pdf) return
    if (useWorkspace.getState().readerPositions[positionKey] !== selectedPage) rememberReaderPosition(positionKey, selectedPage)
    const params = new URLSearchParams(location.hash.split('?')[1])
    if (!location.hash.startsWith('#/library') || (params.has('source') && params.get('source') !== version.sourceId)) return
    if (params.has('version')) params.set('version', version.id)
    params.set('page', String(selectedPage))
    history.replaceState({ ...history.state, pdfPageVersion: version.id }, '', `${location.hash.split('?')[0]}?${params}`)
  }, [pdf, selectedPage, positionKey, version.id, version.sourceId])
  const matches = useMemo(() => matchingPdfPages(version.text, term, pdf?.numPages ?? 0), [term, version.text, pdf?.numPages])
  const moveMatch = (reverse: boolean) => {
    const next = reverse ? [...matches].reverse().find(n => n < selectedPage) ?? matches.at(-1) : matches.find(n => n > selectedPage) ?? matches[0]
    if (next) goTo(next, 'search')
  }
  const zoomSteps = [.25, .5, .75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5, 4]
  function stepZoom(direction: number) {
    const sheet = container.current?.querySelector<HTMLElement>(`[data-pdf-scale][aria-label="PDF page ${selectedPage}"]`)
    const scale = typeof zoom === 'number' ? zoom : Number(sheet?.dataset.pdfScale) || 1
    const next = direction > 0 ? zoomSteps.find(value => value > scale + .001) : zoomSteps.findLast(value => value < scale - .001)
    if (next) setZoom(next)
  }
  const downloadOriginal = !version.originalPurged && onDownloadOriginal && (
    <button type="button" className="knowledge-text-button" disabled={downloading} onClick={onDownloadOriginal}>
      {downloading ? 'Preparing original…' : 'Download original PDF'}
    </button>
  )
  return <section ref={container} className={`pdf-reader${expanded ? ' is-expanded' : ''}${showNotes ? ' show-notes' : ''}`} aria-label="Original PDF reader">
    <div className="pdf-controls" ref={toolbar}><div className="pdf-reader-toolbar"><FilePdf size={18} /><button className="knowledge-icon-button" type="button" aria-label="Previous PDF page" disabled={!pdf || selectedPage <= 1} onClick={() => goTo(selectedPage - 1)}><ArrowLeft size={16} /></button><label><span className="knowledge-sr-only">PDF page</span><input aria-label="PDF page" onFocus={event => event.currentTarget.select()} type="number" inputMode="numeric" min={1} max={pdf?.numPages ?? 1} value={selectedPage} disabled={!pdf} onChange={(event) => { const next = Number(event.target.value); if (Number.isSafeInteger(next) && next >= 1 && next <= (pdf?.numPages ?? 1)) goTo(next) }} /></label><span>of {pdf?.numPages ?? '…'}</span><button className="knowledge-icon-button" type="button" aria-label="Next PDF page" disabled={!pdf || selectedPage >= pdf.numPages} onClick={() => goTo(selectedPage + 1)}><ArrowRight size={16} /></button><span className="pdf-toolbar-spacer" />
    <button className="knowledge-icon-button" type="button" aria-label="Find in PDF" title="Find in PDF" aria-expanded={finding} disabled={!pdf} onClick={() => { setFinding(!finding); setTerm('') }}><MagnifyingGlass size={16}/></button>
    <select aria-label="Page color" value={paper} onChange={event => {
      setPaper(event.target.value)
      try { localStorage.setItem('worldview.pdf.paper', event.target.value) } catch { /* Use session appearance. */ }
    }}><option value="white">Paper</option><option value="warm">Sepia</option><option value="night">Night</option></select><button className="knowledge-icon-button" type="button" aria-label="Zoom out PDF" disabled={!pdf} onClick={() => stepZoom(-1)}><MagnifyingGlassMinus size={16} /></button><select aria-label="PDF zoom" value={zoom} onChange={event => {
      const value = event.target.value
      setZoom(value === 'fit' || value === 'page' ? value : Number(value))
      if (value === 'page') goTo(selectedPage)
    }}><option value="fit">Fit width</option><option value="page">Fit page</option>{zoomSteps.map((value) => <option key={value} value={value}>{Math.round(value * 100)}%</option>)}</select><button className="knowledge-icon-button" type="button" aria-label="Zoom in PDF" disabled={!pdf} onClick={() => stepZoom(1)}><MagnifyingGlassPlus size={16} /></button>
      {!expanded && <button type="button" className="pdf-expand pdf-notes-toggle" aria-expanded={showNotes} onClick={() => setShowNotes(!showNotes)}>{showNotes ? 'Hide notes' : 'Annotations'}</button>}
      <button type="button" className="pdf-expand" aria-pressed={expanded} title={expanded ? 'Exit full window (Esc)' : 'Open PDF in full window'} onClick={() => { setShowNotes(false); setExpanded(value => !value) }}>
        {expanded ? <ArrowsIn size={16}/> : <ArrowsOut size={16}/>}{expanded ? 'Exit full window' : 'Full window'}
      </button>
    </div>
    {finding && <form className="pdf-find" onSubmit={event => { event.preventDefault(); moveMatch(false) }}>
      <input type="search" autoFocus aria-label="Search PDF pages" value={term} placeholder="Find a phrase…" onChange={event => setTerm(event.target.value)} onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); setTerm(''); setFinding(false) }
        if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); moveMatch(true) }
      }}/>
      <span role="status">{term.trim() && (matches.length ? (matches.includes(selectedPage) ? (matches.indexOf(selectedPage) + 1) + ' of ' : '') + matches.length + (matches.length === 1 ? ' page' : ' pages') : 'No matching pages')}</span>
      <button type="button" className="knowledge-text-button" disabled={!matches.length} onClick={() => moveMatch(true)}>Previous</button>
      <button type="submit" className="knowledge-text-button" disabled={!matches.length}>Next</button>
    </form>}
    </div>
    {error ? <div className="pdf-reader-message" role="alert"><FilePdf size={26} /><p>{error}</p><p>Choose Extracted text above to keep reading.</p>{downloadOriginal}</div> : pdf ? <PageStack key={version.id} pdf={pdf} pane={pane} toolbar={toolbar} viewport={viewport}
      paper={paper} zoom={zoom} term={term} jump={jump} selected={selectedPage} setPage={setPage}
      highlights={highlights} onSelect={onSelect} onHighlight={id => { setExpanded(false); if (window.matchMedia('(max-width: 1000px)').matches) setShowNotes(true); onHighlight(id) }} locateId={locateId}
      locateRequest={locateRequest} downloadOriginal={downloadOriginal} onProgress={onProgress} /> : <div className="pdf-reader-message" role="status">Opening the retained PDF…</div>}<p className="pdf-reader-caption">Select text to highlight, comment or save a quote. Your original PDF stays unchanged.</p></section>
}

// Only keep canvases around the viewport. The rest of the document occupies
// its measured space, so the scrollbar can still reach any page immediately.
type StackProps = Pick<PdfReaderProps, 'highlights' | 'onSelect' | 'onHighlight' | 'locateId' | 'locateRequest' | 'onProgress'> & {
  pdf: PDFDocumentProxy; pane: Pane; toolbar: Pane; viewport: Dimensions; paper: string; zoom: Zoom; term: string
  jump: { page: number; reason?: 'search' | 'annotation' } | null; selected: number; setPage: (page: number) => void; downloadOriginal: ReactNode
}
function PageStack({ pdf, pane, toolbar, viewport, paper, zoom, term, jump, selected, setPage, highlights,
  onSelect, onHighlight, locateId, locateRequest, onProgress, downloadOriginal }: StackProps) {
  const stack = useRef<HTMLDivElement>(null)
  const [sizes, setSizes] = useState(() => new Map<number, Dimensions>())
  const measurePage = useCallback((page: number, size: Dimensions) => {
    setSizes(old => {
      const known = old.get(page)
      return known && known.width === size.width && known.height === size.height ? old : new Map(old).set(page, size)
    })
  }, [])
  const layout = useMemo(() => {
    const estimate = sizes.values().next().value ?? { width: 612, height: 792 }
    let top = 0, widest = 0
    const pages = Array.from({ length: pdf.numPages }, (_, i) => {
      const size = sizes.get(i + 1) ?? estimate
      const scale = scaleFor(size, zoom, viewport.width, viewport.height)
      const row = { top, height: size.height * scale, page: i + 1 }
      widest = Math.max(widest, size.width * scale)
      top += row.height + 14
      return row
    })
    function indexAt(y: number) {
      let lo = 0, hi = pages.length
      while (lo + 1 < hi) {
        const mid = (lo + hi) >>> 1
        if (pages[mid].top <= y) lo = mid
        else hi = mid
      }
      return lo
    }
    return { pages, height: top - 14, widest, indexAt }
  }, [pdf, sizes, viewport, zoom])
  const [range, setRange] = useState({ first: selected - 2, last: selected })
  const lastJump = useRef(jump)
  const anchor = useRef({ index: selected - 1, fraction: 0, start: selected === 1 && !jump })
  const update = useEffectEvent(() => {
    const el = pane.current, sheet = stack.current
    if (!el || !sheet || !el.clientHeight) return
    const bar = toolbar.current?.offsetHeight ?? 0
    const y = el.getBoundingClientRect().top + bar - sheet.getBoundingClientRect().top
    const height = Math.max(1, el.clientHeight - bar)
    const first = layout.indexAt(y) - 1, last = layout.indexAt(y + height) + 1
    setRange(old => old.first === first && old.last === last ? old : { first, last })
    const i = layout.indexAt(y + Math.min(height * .35, layout.pages[layout.indexAt(y)].height * .5))
    const row = layout.pages[i]
    anchor.current = { index: i, fraction: (y - row.top) / row.height, start: el.scrollTop < 1 }
    if (row.page !== selected) setPage(row.page)
    onProgress?.({ fraction: Math.max(0, Math.min(1, (y + height) / layout.height)), position: row.page })
  })
  useLayoutEffect(() => {
    const el = pane.current, sheet = stack.current
    if (!el || !sheet) return
    if (jump && jump !== lastJump.current) {
      lastJump.current = jump
      anchor.current = { index: jump.page - 1, fraction: 0, start: false }
    }
    const { index, fraction, start } = anchor.current
    const row = layout.pages[index]
    if (row && !start) {
      const origin = sheet.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
      el.scrollTop = origin + row.top + fraction * row.height - (toolbar.current?.offsetHeight ?? 0)
    }
    update()
    const sync = () => update()
    el.addEventListener('scroll', sync, { passive: true })
    return () => el.removeEventListener('scroll', sync)
  }, [layout, jump, pane, toolbar])
  const start = Math.max(0, range.first)
  return <div className="pdf-page-scroll" data-paper={paper}>
    <div ref={stack} className="pdf-stack" style={{ height: layout.height, minWidth: layout.widest }}>
      {layout.pages.slice(start, range.last + 1).map(row => <div className="pdf-sheet" key={row.page} style={{ top: row.top, height: row.height }}>
        <PdfPage key={`${zoom}:${viewport.width}:${viewport.height}`} pdf={pdf} pageNumber={row.page} width={viewport.width}
          height={viewport.height} zoom={zoom} measurePage={measurePage} scroller={pane} term={term} jump={jump}
          highlights={highlights.filter(h => h.page === row.page)} onSelect={onSelect} onHighlight={onHighlight}
          locateId={locateId} locateRequest={locateRequest} downloadOriginal={downloadOriginal} />
      </div>)}
    </div>
  </div>
}

function PdfPage({ term, pdf, downloadOriginal, pageNumber, width, height, zoom, highlights, onSelect, onHighlight, locateId, locateRequest, scroller, measurePage, jump }:
  Omit<StackProps, 'paper' | 'viewport' | 'toolbar' | 'selected' | 'setPage' | 'pane'> & Dimensions &
  { pageNumber: number; scroller: Pane; measurePage: (page: number, size: Dimensions) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), layer = useRef<HTMLDivElement>(null), pageRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width, height: width * 1.414, scale: 1 }), [error, setError] = useState(''), [ready, setReady] = useState(false), [hasText, setHasText] = useState(true)
  useEffect(() => {
    let active = true, render: RenderTask | undefined, textLayer: TextLayer | undefined, page: PDFPageProxy | undefined
    void (async () => { page = await pdf.getPage(pageNumber); if (!active || !canvas.current || !layer.current) return; const base = page.getViewport({ scale: 1 }), scale = scaleFor(base, zoom, width, height), viewport = page.getViewport({ scale }); measurePage(pageNumber, { width: base.width, height: base.height }); if (viewport.width * viewport.height > 24_000_000) throw new Error('This page is too large at this zoom. Choose Fit width or a smaller zoom.'); setSize({ width: viewport.width, height: viewport.height, scale: viewport.width / base.width * (page.userUnit || 1) }); const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(12_000_000 / (viewport.width * viewport.height))); canvas.current.width = Math.ceil(viewport.width * ratio); canvas.current.height = Math.ceil(viewport.height * ratio); render = page.render({ canvas: canvas.current, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] }); void render.promise.catch(() => {}); const content = await page.getTextContent(); if (!active || !layer.current) return; setHasText(content.items.some((entry) => 'str' in entry && entry.str.trim())); const library = await import('pdfjs-dist'); if (!active || !layer.current) return; textLayer = new library.TextLayer({ textContentSource: content, container: layer.current, viewport }); await Promise.all([render.promise, textLayer.render()]); if (active) setReady(true) })().catch((cause: unknown) => { if (active) setError(failureText(cause)) })
    return () => { active = false; render?.cancel(); textLayer?.cancel(); page?.cleanup() }
  }, [pdf, pageNumber, width, height, zoom, measurePage])
  useEffect(() => {
    if (!ready || !locateId || jump?.reason !== 'annotation' || jump.page !== pageNumber) return
    scrollWithinReader(scroller.current, pageRef.current?.querySelector<HTMLElement>(`[data-pdf-highlight="${CSS.escape(locateId)}"]`))
  }, [ready, locateId, locateRequest, jump, pageNumber, scroller])
  useEffect(() => {
    if (!ready || !layer.current) return
    const key = pdfSearchKey(term)
    if (!key) {
      layer.current.querySelectorAll('.pdf-match').forEach(span => span.classList.remove('pdf-match'))
      return
    }
    const spans = [...layer.current.querySelectorAll<HTMLElement>('span:not(.markedContent)')]
    const pieces = spans.map(span => pdfSearchKey(span.textContent ?? ''))
    const text = pieces.join('')
    let match = key ? text.indexOf(key) : -1, offset = 0
    for (const [i, span] of spans.entries()) {
      const end = offset + pieces[i].length
      while (match >= 0 && match + key.length <= offset) match = text.indexOf(key, match + key.length)
      span.classList.toggle('pdf-match', match >= 0 && match < end)
      offset = end
    }
    if (jump?.reason === 'search' && jump.page === pageNumber && key) scrollWithinReader(scroller.current, layer.current.querySelector('.pdf-match'))
  }, [ready, term, jump, pageNumber, scroller])
  const select = () => { if (!ready || !pageRef.current) return; const selected = pdfSelection(pageRef.current, pageNumber, window.getSelection()); if (selected) onSelect(selected) }
  return <><div ref={pageRef} data-pdf-scale={size.scale} className={`pdf-page ${ready ? 'is-ready' : ''}`} style={{ width: size.width, height: size.height, '--total-scale-factor': size.scale } as CSSProperties} onMouseUp={select} onTouchEnd={select} onKeyUp={select} onClick={(event) => { if (!pageRef.current || !window.getSelection()?.isCollapsed) return; const bounds = pageRef.current.getBoundingClientRect(), x = (event.clientX - bounds.left) / bounds.width, y = (event.clientY - bounds.top) / bounds.height, hit = highlights.find((entry) => entry.rects.some((rect) => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height)); if (hit) onHighlight(hit.id) }} aria-label={`PDF page ${pageNumber}`}><canvas ref={canvas} style={{ width: size.width, height: size.height }} aria-label={`Original appearance of PDF page ${pageNumber}`} /><div ref={layer} className="textLayer" aria-label={`Selectable text on PDF page ${pageNumber}`} />{highlights.flatMap((entry) => entry.rects.map((rect, index) => <button key={`${entry.id}:${index}`} type="button" data-pdf-highlight={entry.id} tabIndex={index ? -1 : 0} aria-label={`Page ${pageNumber} highlight: ${entry.quote.slice(0, 100)}`} className={`pdf-page-highlight pdf-page-highlight--${entry.color} ${locateId === entry.id ? 'is-located' : ''}`} style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }} onClick={() => onHighlight(entry.id)} />))}{!ready && !error && <span className="pdf-page-loading" role="status">Rendering page {pageNumber}…</span>}</div>{error && <div className="pdf-reader-message" role="alert"><p>{error}</p>{downloadOriginal}</div>}{ready && !hasText && <p className="pdf-reader-caption">This page is an image without selectable text. You can still keep a note beside the original.</p>}</>
}
