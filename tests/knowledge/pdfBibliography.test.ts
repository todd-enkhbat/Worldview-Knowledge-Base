import { expect, it } from 'vitest'
import { cleanPdfFilename, detectPdfBibliography } from '../../src/knowledge/pdfBibliography.ts'
import { authorProfile } from '../../src/bookshelf/authorProfiles.ts'
import type { ReadingTopic } from '../../src/reading/types.ts'

it('recognizes an archive cover and uses its citation year rather than its access date', () => {
  expect(detectPdfBibliography(
    'Philosophical Review\n\nMain Trends in Recent Philosophy: Two Dogmas of Empiricism\nAuthor(s): W. V. Quine\nSource: The Philosophical Review, Vol. 60 (Jan., 1951), pp. 20-43\nAccessed: 18-11-2017',
    'Two Dogmas (Quine) (1).pdf',
  )).toEqual({ title: 'Two Dogmas of Empiricism', authors: ['Willard Van Orman Quine'], year: 1951, yearBasis: 'published' })
})

it('reads an embedded byline or a printed writing date and does not invent missing data', () => {
  expect(detectPdfBibliography('Draft dated: March 12, 1970\nAbstract', 'reading_1 (2).pdf',
    { title: 'Logic and Science', author: 'Jane Doe; Max Example' })).toMatchObject({
    title: 'Logic and Science', authors: ['Jane Doe', 'Max Example'], year: 1970, yearBasis: 'written',
  })
  expect(detectPdfBibliography('A paragraph about something in 1958.', 'Course_reading (2).pdf',
    { title: 'Untitled', author: 'Microsoft Word' })).toEqual({ title: undefined, authors: [], year: undefined, yearBasis: undefined })
  expect(cleanPdfFilename('Course_reading (2).pdf')).toBe('Course reading')
})

it('matches a unique thinker alias without merging ambiguous profiles', () => {
  const topic: ReadingTopic = { id: 'one', name: 'A. J. Ayer', aliases: ['Alfred Jules Ayer'], thinker: true, createdAt: 0 }
  expect(authorProfile('A.J. Ayer', [topic])).toEqual(topic)
  expect(authorProfile('Alfred Jules Ayer', [topic])).toEqual(topic)
  expect(authorProfile('A.J. Ayer', [topic, { ...topic, id: 'two' }])).toEqual(topic)
})

it('ignores filename metadata and reads a numbered multiline chapter heading', () => {
  const text = '   1\n A Modest Proposal Concerning Laws,\n Counterfactuals, and Explanations\n\n1. METHODOLOGICAL PROLEGOMENON\n\nPhilosophical analyses'
  expect(detectPdfBibliography(text, 'maudlin on laws (1).pdf', { title: '0199218218.pdf' })).toEqual({
    title: 'A Modest Proposal Concerning Laws, Counterfactuals, and Explanations',
    authors: ['Tim Maudlin'], year: 2007, yearBasis: 'published',
  })
  expect(detectPdfBibliography('1\nAn Unattributed Chapter\n\n1. INTRODUCTION', '0999.pdf', { title: '0999.pdf' }))
    .toMatchObject({ title: 'An Unattributed Chapter', authors: [] })
})

it('reads a plain academic byline above affiliations or an abstract', () => {
  expect(detectPdfBibliography('A Study of Induction\nJane Doe and May Lee\nDepartment of Philosophy\nAbstract', 'download.pdf'))
    .toMatchObject({ title: 'A Study of Induction', authors: ['Jane Doe', 'May Lee'] })
})
