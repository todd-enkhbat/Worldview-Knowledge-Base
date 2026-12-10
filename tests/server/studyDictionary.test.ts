import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { lookupDictionary } from '../../server/studyDictionary.ts'

const folders: string[] = []
function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'dictionary-test-'))
  folders.push(dir)
  return dir
}
afterEach(() => {
  vi.unstubAllGlobals()
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})

it('defines capitalized and punctuated English, irregular inflections, and phrases offline', async () => {
  const network = vi.fn()
  vi.stubGlobal('fetch', network)
  const dir = folder()
  expect((await lookupDictionary(dir, '“Prescient.”', 'en')).definitions[0])
    .toMatchObject({ term: 'prescient', language: 'en', senses: [{ pos: 'adjective', meaning: expect.any(String) }], related: expect.any(Array) })
  expect((await lookupDictionary(dir, 'went', 'en')).definitions[0]?.term).toBe('go')
  expect((await lookupDictionary(dir, 'state of the art', 'en')).definitions[0]?.term).toBe('state of the art')
  expect(network).not.toHaveBeenCalled()
})

it('keeps ranked nearby spellings when the remote dictionary is unavailable', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Offline')))
  const response = await lookupDictionary(folder(), 'presient', 'en')
  expect(response).toMatchObject({ definitions: [], onlineUnavailable: true })
  expect(response.suggestions[0]).toBe('prescient')
})

it('looks up words outside the local lexicon without sending their note context', async () => {
  const network = vi.fn().mockResolvedValue(Response.json({ en: [{ partOfSpeech: 'noun', language: 'English', definitions: [{ definition: '<b>A test gloss</b>' }] }] }))
  vi.stubGlobal('fetch', network)
  const result = await lookupDictionary(folder(), 'Examplewordzz', 'en')
  expect(result.definitions[0]).toMatchObject({ term: 'examplewordzz', senses: [{ pos: 'noun', meaning: 'A test gloss' }] })
  expect(network.mock.calls[0][0]).toBe('https://en.wiktionary.org/api/rest_v1/page/definition/examplewordzz')
})
