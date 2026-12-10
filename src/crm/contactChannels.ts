export type ChannelKind = 'emails' | 'phones' | 'urls'
export function normalizeChannel(kind: ChannelKind, raw: string): string {
  const value = raw.trim()
  if (!value) return ''
  if (kind === 'emails') {
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)) throw Error('Enter an email address such as name@company.com.')
    return value
  }
  if (kind === 'phones') {
    const number = value.replace(/[\s().-]/g, '').replace(/^00/, '+')
    if (!/^\+[1-9]\d{7,14}$/.test(number)) throw Error('Include the country code, for example +1 212 555 0123 or +976 9911 2233.')
    return number
  }
  let url: URL
  try { url = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value) } catch { throw Error('Enter a website such as company.com.') }
  if (!['https:', 'http:'].includes(url.protocol) || !url.hostname.includes('.') || url.username || url.password || /\s/.test(value)) throw Error('Enter a valid HTTP or HTTPS website without credentials.')
  return url.href
}
export function normalizeChannels(kind: ChannelKind, values: string[]) { return [...new Set(values.filter(value => value.trim()).map(value => normalizeChannel(kind, value)))] }
