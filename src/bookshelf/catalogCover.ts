/** Race only sources for the selected edition. A tiny search thumbnail should
 * never beat a readable jacket just because its server answered first. */
export async function catalogCover(urls: readonly string[]): Promise<Blob | null> {
  if (!urls.length) return null
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
  const options: { blob: Blob; width: number }[] = []
  try {
    return await Promise.any([...new Set(urls)].map(async url => {
      const response = await fetch(url, { signal })
      if (!response.ok) throw Error('Cover not available')
      const blob = await response.blob()
      if (typeof createImageBitmap !== 'function') return blob
      const image = await createImageBitmap(blob)
      const { width, height } = image
      image.close()
      if (width < 80 || height < 100) throw Error('Placeholder')
      if (width >= 360 && height >= 480) return blob
      options.push({ blob, width })
      throw Error('Thumbnail')
    }))
  } catch {
    return options.sort((a, b) => b.width - a.width)[0]?.blob ?? null
  } finally { controller.abort() }
}
