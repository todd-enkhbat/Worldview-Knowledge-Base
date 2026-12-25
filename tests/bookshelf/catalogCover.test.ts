import { afterEach, expect, it, vi } from 'vitest'
import { catalogCover } from '../../src/bookshelf/catalogCover.ts'

afterEach(() => vi.unstubAllGlobals())

it('prefers a readable exact edition and ignores a placeholder or duplicate URL', async () => {
  const get = vi.fn(async (url: string) => new Response(url))
  vi.stubGlobal('fetch', get)
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    const width = Number(await blob.text())
    return { width, height: width * 1.5, close() {} }
  })
  expect(await (await catalogCover(['1','128','128','640']))?.text()).toBe('640')
  expect(get).toHaveBeenCalledTimes(3)
  expect(await (await catalogCover(['128','290']))?.text()).toBe('290')
  expect(await catalogCover(['1'])).toBeNull()
})
