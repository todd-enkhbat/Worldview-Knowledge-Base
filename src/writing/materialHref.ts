// Portable references to specific Library items. Keep general URL validation HTTP-only.
export function libraryHref(url: string): string | null {
  return /^#\/(?:library\?source=[\w%+.~-]+(?:&(?:folder|version)=[\w%+.~-]+)?|bookshelf\?book=[\w%+.~-]+(?:&note=[\w%+.~-]+)?|write\?doc=[\w%+.~-]+|(?:library\?folder|topics\?topic|profiles\?file|people\?person|people\?tab=companies&company)=[\w%+.~-]+)$/.test(url) ? url : null
}

export function materialHref(kind: unknown, id: string) {
  if (kind === 'reference') return libraryHref(id) ?? ''
  return (kind === 'book' ? '#/bookshelf?book=' : '#/library?source=') + encodeURIComponent(id)
}
