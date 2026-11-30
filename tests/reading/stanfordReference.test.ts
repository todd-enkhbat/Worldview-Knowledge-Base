import { expect, it } from 'vitest'
import { readStanfordEntry } from '../../server/stanfordEntry.ts'
import { stanfordReference } from '../../src/reading/stanford.ts'
import { emptyReading } from '../../src/reading/model.ts'
import { writingOriginalReferences } from '../../src/data/worldSnapshot.ts'

it('resolves official entries, keeps literary context separate and leaves unknown names alone', () => {
  expect(stanfordReference('Hannah Arendt', [])).toEqual({slug:'arendt',related:false})
  expect(stanfordReference('Volition', [])).toEqual({slug:'freewill',related:false})
  expect(stanfordReference('Enkidu', [])).toEqual({slug:'fictional-entities',related:true})
  expect(stanfordReference('A newly invented name', [])).toBeNull()
})

it('attributes the excerpt to its article and limits the quotation', () => {
  const html = '<meta name="citation_author" content="Smith, Jane"><h1>A title</h1><div id="preamble"><p>' + 'word '.repeat(40) + '</p></div>'
  const entry = readStanfordEntry(html)
  expect(entry.title).toBe('A title')
  expect(entry.authors).toEqual(['Jane Smith'])
  expect(entry.introduction.split(' ')).toHaveLength(25)
  expect(() => readStanfordEntry('<h1>Error</h1>')).toThrow()
})

it('keeps originals belonging only to picture-only profile notes in a backup', () => {
  const assetId = 'writing-' + 'a'.repeat(64)
  const reading = emptyReading()
  reading.topics.push({id:'figure',name:'Enkidu',createdAt:0,profileNotes:[{
    id:'note',body:'',attachments:[{assetId,name:'Relief.png',mime:'image/png',bytes:123}]
  }]})
  expect(writingOriginalReferences({'reading.v1':reading})).toEqual(new Set([assetId]))
})
