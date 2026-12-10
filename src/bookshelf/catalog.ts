export interface CatalogAuthor { name: string; id: string | null }
export interface CatalogWork { id: string; title: string; authors: CatalogAuthor[]; year: number | null; editionCount: number; preferredEdition: string | null }
export interface CatalogEdition { sourceUrl?:string; providerIds?:string[]; googleCover?:boolean; googleCoverId?:string; publisherCover?:boolean; translator?:string; representative?:boolean; id: string; title: string; subtitle: string; editionLabel: string; publisher: string; date: string; year: number | null; language: string; isbn: string; pages: number | null; coverId: number | null }
export interface BookCatalogRef { providerIds?:string[]; representative?:boolean; workId: string; editionId: string; authors: CatalogAuthor[]; editionLabel: string; publisher: string; language: string; coverId: number | null }
export const catalogEditionLabel = (edition: CatalogEdition) => [edition.editionLabel, edition.translator, edition.publisher, edition.date, edition.language].filter(Boolean).join(' · ') || edition.id
export const authorNameKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')
export const editionIsbn = (isbn?: string) => {
  const value = isbn?.replace(/[\s-]/g, '').toUpperCase() ?? ''
  if (/^\d{9}[\dX]$/.test(value)) {
    const check = Array.from(value).reduce((total, digit, index) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - index), 0)
    if (check % 11) return ''
    const prefix = '978' + value.slice(0, -1)
    const sum = Array.from(prefix).reduce((total, n, index) => total + Number(n) * (index % 2 ? 3 : 1), 0)
    return prefix + (10 - sum % 10) % 10
  }
  if (!/^97[89]\d{10}$/.test(value)) return ''
  const check = Array.from(value).reduce((total, n, index) => total + Number(n) * (index % 2 ? 3 : 1), 0)
  return check % 10 ? '' : value
}

export interface EditionResult { work: CatalogWork; edition: CatalogEdition }
export function catalogLink(id:string) {
  return id.startsWith('gb:') ? 'https://books.google.com/books?id='+encodeURIComponent(id.slice(3)) : 'https://openlibrary.org/books/'+id
}
function providerCover(row: CatalogEdition) {
  if (row.coverId) return '/api/book-catalog/cover?id='+row.coverId
  const googleId = row.googleCoverId || (row.googleCover && row.id.startsWith('gb:') ? row.id.slice(3) : '')
  if (googleId) return '/api/book-catalog/google-cover?id='+encodeURIComponent(googleId)
  return ''
}
export function editionCover(row: CatalogEdition) {
  return row.publisherCover ? '/api/book-catalog/publisher-cover?isbn=' + encodeURIComponent(row.isbn) : providerCover(row)
}
export function editionCoverCandidates(row: CatalogEdition) {
  const isbn = editionIsbn(row.isbn)
  return [...new Set([editionCover(row), providerCover(row), isbn ? '/api/book-catalog/isbn-cover?isbn=' + isbn : ''].filter(Boolean))]
}
const searchTerms = (input: string) => input.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
export function rankedEditions(rows:EditionResult[], query:string) {
  const terms = searchTerms(query.replace(/phenomonology/ig, 'phenomenology'))
  const isbn = editionIsbn(query)
  const phrase = terms.join(' ')
  const score = ({work, edition}: EditionResult) => {
    const title = searchTerms(edition.title).join(' ')
    const authors = work.authors.flatMap(a => searchTerms(a.name))
    const metadata = new Set([...searchTerms([edition.title, edition.subtitle, edition.translator, edition.publisher, edition.language, edition.editionLabel].filter(Boolean).join(' ')), ...authors])
    return (isbn && isbn === editionIsbn(edition.isbn) ? 1000 : 0) +
      (phrase && title === phrase ? 200 : phrase && phrase.includes(title) ? 100 : 0) +
      terms.filter(term => metadata.has(term)).length * 10 +
      terms.filter(term => authors.includes(term)).length * 3 +
      Number(!!edition.sourceUrl) * 8 + Number(!!editionCover(edition)) * 6 + Number(!!edition.translator) * 4
  }
  const seen=new Map<string,EditionResult>()
  for(const row of rows){
    const old=seen.get(row.edition.id)
    if (!old || !old.edition.sourceUrl && (row.edition.sourceUrl || row.edition.pages || row.edition.translator || row.edition.editionLabel || !editionCover(old.edition) && editionCover(row.edition))) {
      seen.set(row.edition.id, { ...row, edition: { ...row.edition, googleCoverId: row.edition.googleCoverId ?? old?.edition.googleCoverId } })
    }
  }
  const found=new Map<string,EditionResult>()
  const covers=new Map<number,Set<string>>()
  for(const {edition:e} of seen.values())if(e.coverId){
    const identities=covers.get(e.coverId)??new Set<string>()
    identities.add(editionIsbn(e.isbn)||e.id);covers.set(e.coverId,identities)
  }
  for(const row of [...seen.values()].sort((a,b)=>score(b)-score(a))){
    const e=row.edition,isbn=editionIsbn(e.isbn)
    const key=isbn?[isbn,e.title,e.year,e.language,e.publisher,e.editionLabel,e.translator].join('|').toLowerCase():e.id
    const existing=found.get(key)
    if(existing){existing.edition.providerIds=[...new Set([...(existing.edition.providerIds??[]),e.id])];continue}
    found.set(key,{...row,edition:{...e,providerIds:e.providerIds??[e.id],representative:e.representative||!!e.coverId&&(covers.get(e.coverId)?.size??0)>1}})
  }
  return [...found.values()]
}
