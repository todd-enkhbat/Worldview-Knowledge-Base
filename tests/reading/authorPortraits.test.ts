import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { closeRepo, completeFirstRun, getStore, initRepo } from '../../src/data/repo.ts'
import { createMemoryStore } from '../../src/data/memoryStore.ts'
import {
  decodeReading, initializeReading, READING_KV, resetReading, saveThinker, saveThinkerPortrait, useReading
} from '../../src/reading/store.ts'

const name = 'Carl Gustav Hempel'
const portrait = 'data:image/webp;base64,AA=='
const source = 'https://en.wikipedia.org/wiki/File:Carl_Gustav_Hempel.jpg'
const identity = {wikidataId:'Q61885',description:'German philosopher',aliases:['Carl G. Hempel']}

beforeEach(async () => {
  await initRepo({store:createMemoryStore()})
  await completeFirstRun({T0:Date.UTC(1990,0,1),start:'empty'})
  await initializeReading()
})
afterEach(async () => {
  resetReading()
  await closeRepo()
  vi.unstubAllGlobals()
})

it('keeps the portrait from the first lookup, including the credit after reloading',async () => {
  const lookup = vi.fn(async () => Response.json({...identity,portrait,source}))
  vi.stubGlobal('fetch',lookup)
  await saveThinker(name)
  expect(lookup).toHaveBeenCalledTimes(1)
  const state = decodeReading(await getStore().getKv(READING_KV))
  expect(state.topics[0]).toMatchObject({portrait,portraitPage:source,wikidataId:identity.wikidataId})
  expect(state.topics[0].portraitSource).toBeUndefined()
})

it('keeps manual portraits and removals when a public lookup finishes late',async () => {
  const custom = 'data:image/webp;base64,AQ=='
  await saveThinkerPortrait(name,portrait,source,identity)
  await saveThinkerPortrait(name,custom)
  await saveThinkerPortrait(name,portrait,source,identity)
  expect(useReading.getState().topics[0].portrait).toBe(custom)
  expect(useReading.getState().topics[0].portraitPage).toBeUndefined()
  await saveThinkerPortrait(name)
  await saveThinkerPortrait(name,portrait,source,identity)
  expect(useReading.getState().topics[0].skipPortraitLookup).toBe(true)
  expect(useReading.getState().topics[0].portrait).toBeUndefined()
})

it('leaves namesakes with a different public identity untouched',async () => {
  await saveThinkerPortrait(name,undefined,undefined,identity)
  await saveThinkerPortrait(name,portrait,source,{...identity,wikidataId:'Q123'})
  expect(useReading.getState().topics[0].wikidataId).toBe(identity.wikidataId)
  expect(useReading.getState().topics[0].portrait).toBeUndefined()
})

it('shares an in-flight request across startup scans and drops it after completion', async () => {
  const lookup = vi.fn(async () => Response.json({...identity,portrait,source}))
  vi.stubGlobal('fetch',lookup)
  const {lookupThinker} = await import('../../src/reading/store.ts')
  const load = () => lookupThinker(name,identity.wikidataId)
  const matches = await Promise.all(Array.from({length:6},load))
  expect(lookup).toHaveBeenCalledTimes(1)
  expect(matches.every(match=>match?.portrait===portrait)).toBe(true)
  await load()
  expect(lookup).toHaveBeenCalledTimes(2)
})
