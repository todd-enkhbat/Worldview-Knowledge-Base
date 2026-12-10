import { getStore, getWorldGeneration, isRepoReady } from '../data/repo.ts'
import { cleanPdfFilename, detectPdfBibliography, placeholderPdfTitle } from '../knowledge/pdfBibliography.ts'
import { recoverPdfBibliography, useKnowledge } from '../knowledge/index.ts'
import { isPdfVersion } from '../reading/pdfModel.ts'
import { updateBook, useBookshelf } from './store.ts'

/** Only backfill legacy imports whose shelf title still comes from the filename. */
export async function recoverArticleBibliography(onlyBookId?: string) {
  const store = getStore(), generation = getWorldGeneration()
  const current = () => isRepoReady() && getStore() === store && getWorldGeneration() === generation
  const { sources, versions } = useKnowledge.getState()
  const sourcesById = new Map(sources.filter(source => !source.deleted && !source.excluded).map(source => [source.id, source]))
  const versionsById = new Map(versions.map(version => [version.id, version]))
  for (const book of useBookshelf.getState().books) {
    if (!current()) return
    if (onlyBookId && onlyBookId !== book.id) continue
    if (book.archivedAt || book.kind !== 'article' || !book.sourceId) continue
    const source = sourcesById.get(book.sourceId)
    const version = versionsById.get(book.sourceVersionId ?? source?.currentVersionId ?? '')
    if (!source || !version || version.id !== source.currentVersionId || !isPdfVersion(version) || version.sourceId !== source.id ||
      !placeholderPdfTitle(book.title, version.originalName)) continue
    const detected = detectPdfBibliography(version.text, version.originalName)
    if (Array.isArray(version.metadata?.authors) && version.metadata.authors.length) {
      detected.authors = version.metadata.authors.filter((name): name is string => typeof name === 'string')
    }
    const title = source.title !== book.title ? source.title : detected.title ?? cleanPdfFilename(version.originalName)
    const patch = {
      ...(book.pages === null && Array.isArray(version.metadata?.pages) && version.metadata.pages.length && { pages: version.metadata.pages.length }),
      ...(title !== book.title && { title }),
      ...(!book.authors.length && detected.authors.length && { authors: detected.authors }),
      ...(book.year === null && detected.year && { year: detected.year }),
    }
    if (!Object.keys(patch).length) continue
    await recoverPdfBibliography(source.id, version.id, book.title, detected)
    if (!current()) return
    const latest = useBookshelf.getState().books.find(entry => entry.id === book.id)
    if (latest && latest.updatedAt === book.updatedAt) await updateBook(book.id, patch, book.updatedAt)
  }
}
