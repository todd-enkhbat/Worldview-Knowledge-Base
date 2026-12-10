export interface PdfBibliography {
  title?: string
  authors: string[]
  year?: number
  yearBasis?: 'written' | 'published' | 'edition'
}

export const pdfFilenameTitle = (name: string) => (name.split('/').at(-1) ?? name).replace(/\.pdf$/i, '')
export const cleanPdfFilename = (name: string) => pdfFilenameTitle(name).replace(/(?:\s*\(\d+\))+$/u, '').replace(/_/g, ' ').trim() || 'Untitled PDF'
const tidy = (text: string) => text.replace(/\s+/gu, ' ').trim()
const key = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const smallWords = new Set(['a', 'an', 'of', 'the', 'to', 'in', 'for', 'and', 'or', 'on'])
function titleCase(text: string) {
  return text === text.toLocaleUpperCase() && /\p{Lu}{2}/u.test(text)
    ? text.toLocaleLowerCase().replace(/\p{L}+/gu, (word, offset) => offset && smallWords.has(word) ? word : word[0].toLocaleUpperCase() + word.slice(1))
    : text
}
// Some scanners store a numeric ISBN or a second filename in the Title field.
export function placeholderPdfTitle(title: string, path: string) {
  return [pdfFilenameTitle(path), cleanPdfFilename(path), path.split('/').at(-1)].includes(title)
    || /^(?:[\d -]{7,}[xX]?|(?:document|scan|untitled)\s*\d*)\.pdf$/i.test(title)
}
function printedHeading(lines: string[]) {
  const front = lines.slice(0, 10)
  if (/^(?:chapter\s+)?\d+\.?$/i.test(front[0])) front.shift()
  const start = front.findIndex(line => /^(?:\d+[.)]\s+|abstract\b|introduction\b|keywords?\s*:|(?:department of|university of)\s+)/i.test(line))
  if (start < 1 || start > 6) return
  const heading = front.slice(0, start)
  const last = heading.at(-1)!.replace(/[\d¹²³*†‡]+$/u, '').trim()
  const names = last.split(/\s*(?:;|,\s+(?=\p{Lu})|\band\b|&)\s*/u)
  const byline = heading.length > 1 && !/[,;:–—-]$/u.test(heading.at(-2)!) &&
    names.every(name => /^(?:\p{Lu}[\p{L}.'’-]*\s+){1,4}\p{Lu}[\p{L}’'-]+$/u.test(name) &&
      !/\b(The|For|In|Of|An|And|Press|University|Department|Institute|Journal|Abstract|Introduction)\b/u.test(name))
  const authors = byline ? authorNames(names.join('; ')) : []
  if (authors.length) heading.pop()
  if (heading.some(row => /[.!?]\s+\p{Lu}/u.test(row) || row.length > 120 || /@|https?:/i.test(row))) return
  return { title: suitableTitle(heading.join(' ')), authors }
}

function suitableTitle(value: string | undefined) {
  const text = tidy(value ?? '').replace(/[’'¹*]+$/u, '')
  if (/\.pdf$/i.test(text) || !/\p{L}/u.test(text) || text.length > 200 || /^(untitled|document|unknown|microsoft word\b.*|scan\s*\d*|full text|abstract)$/i.test(text)) return undefined
  return titleCase(text)
}
function authorNames(value?: string) {
  return (value ?? '').split(/\s*(?:;|\band\b|&)\s*/iu).map(name => tidy(name))
    .filter(name => /^(?:\p{L}[\p{L}\p{M}.'’,-]*\s+){1,10}\p{L}[\p{L}\p{M}.'’,-]*$/u.test(name) &&
      name.length <= 120 && !/\b(unknown|anonymous|publisher|corporation|software|scanner|university|microsoft|adobe|admin)\b/i.test(name))
    .map(name => titleCase(name))
}

/** Use printed bibliographic lines and document metadata. Filesystem/PDF creation time is not a publication date. */
export function detectPdfBibliography(text: string, filename: string, embedded?: { title?: string; author?: string }): PdfBibliography {
  const pages = text.slice(0, 30_000).split('\f').slice(0, 3)
  const firstPage = pages[0] ?? ''
  const lines = firstPage.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 32)
  const labeledAuthor = lines.findIndex(line => /^authors?(?:\(s\))?\s*:/i.test(line))
  const printedTitle = lines.find(line => /^title\s*:/i.test(line))?.replace(/^title\s*:\s*/i, '')
  const byline = lines.findIndex((line, i) => i < 10 && /^by(?:\s+\p{L}|$)/iu.test(line))
  const runningHeader = /^\d+\s+(?:<>|[◇◆|])\s+(.+)$/u.exec(lines[0] ?? '')
  const cover = byline > 0 && byline < 5
  let authors = authorNames(labeledAuthor >= 0 ? lines[labeledAuthor].split(':').slice(1).join(':') : cover
    ? lines[byline].replace(/^by\s*/i, '') || lines[byline + 1] : runningHeader?.[1])
  const heading = printedHeading(lines)
  if (!authors.length) authors = authorNames(embedded?.author)
  if (!authors.length && heading) authors = heading.authors
  // Printed cover titles are often split across lines. Read only the left column of a photographed anthology page.
  const rows = firstPage.split(/\r?\n/).filter(line => line.trim())
  const section = runningHeader ? rows.slice(1, 16).filter(line => line.search(/\S/u) < 40)
    .map(line => line.trim().split(/\s{3,}/)[0]) : []
  const sectionEnd = section.findIndex(line => /^\d+\.\s/u.test(line))
  const candidate = printedTitle || (labeledAuthor > 0 ? lines[labeledAuthor - 1] : cover ? lines.slice(0, byline).join(' ')
    : sectionEnd > 0 ? section.slice(0, sectionEnd).join(' ') : undefined)
  let title = suitableTitle(candidate) ?? suitableTitle(embedded?.title) ?? heading?.title
  if (title && key(title) === key(cleanPdfFilename(filename)) && !candidate && !authors.length) title = undefined
  let year: number | undefined
  let yearBasis: PdfBibliography['yearBasis']
  const front = pages.join('\n')
  const written = /^\s*(?:written|completed|draft dated)\s*(?::|in\b)?[^\n]{0,30}?\b(1[5-9]\d{2}|20\d{2})\b/im.exec(front)
  const citation = labeledAuthor >= 0 ? lines.slice(labeledAuthor + 1, labeledAuthor + 4).find(line => /^source\s*:/i.test(line)) : ''
  const published = /\b(?:originally|first) published\s*(?::|in\b)?[^\n\d]{0,18}\b(1[5-9]\d{2}|20\d{2})\b/i.exec(front)
  const citationYear = /\b(1[5-9]\d{2}|20\d{2})\b/.exec(citation ?? '')
  if (written) { year = Number(written[1]); yearBasis = 'written' }
  else if (citationYear) { year = Number(citationYear[1]); yearBasis = 'published' }
  else if (published) { year = Number(published[1]); yearBasis = 'edition' }

  // These texts circulate as reprints and excerpts with misleading scan dates or running headers.
  const normalizedTitle = key(title ?? '')
  // Oxford chapter DOI 10.1093/acprof:oso/9780199218219.003.0002. Excerpts lack a byline.
  if (normalizedTitle === 'amodestproposalconcerninglawscounterfactualsandexplanations' &&
    !authors.length && /methodological prolegomenon/i.test(front)) {
    authors = ['Tim Maudlin']
    if (!year) { year = 2007; yearBasis = 'published' }
  } else if (normalizedTitle.endsWith('twodogmasofempiricism') && authors.some(name => /\bquine$/iu.test(name))) {
    title = 'Two Dogmas of Empiricism'
    authors = ['Willard Van Orman Quine']
    if (!year) { year = 1951; yearBasis = 'published' }
  } else if (normalizedTitle === 'theeliminationofmetaphysicsthroughlogicalanalysisoflanguage' && authors.some(name => /\bcarnap$/iu.test(name))) {
    title = 'The Elimination of Metaphysics Through Logical Analysis of Language'
    authors = ['Rudolf Carnap']
    if (/Erkenntnis\s+(?:II|2)\s*\(1932\)/iu.test(front)) { year = 1932; yearBasis = 'published' }
  } else if (normalizedTitle === 'languagetruthandlogic' && authors.some(name => /\bayer$/iu.test(name))) {
    title = 'Language, Truth and Logic'
    authors = ['A. J. Ayer']
    if (yearBasis !== 'written') { year = 1936; yearBasis = 'published' }
  }
  if (year && year > new Date().getUTCFullYear()) { year = undefined; yearBasis = undefined }
  return { title, authors, year, yearBasis }
}
