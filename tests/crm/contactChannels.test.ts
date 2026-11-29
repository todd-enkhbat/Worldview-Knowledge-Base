import { expect, it } from 'vitest'
import { normalizeChannel, normalizeChannels } from '../../src/crm/contactChannels.ts'
it('validates email addresses and rejects plain text', () => {
  expect(normalizeChannel('emails', ' name@example.com ')).toBe('name@example.com')
  for (const input of ['name', 'name@', '@example.com', 'name example.com']) expect(() => normalizeChannel('emails', input)).toThrow('email')
})
it('requires international phone numbers without guessing the country', () => {
  expect(normalizeChannel('phones', '+976 9911 2233')).toBe('+97699112233')
  expect(normalizeChannel('phones', '0044 20 7946 0018')).toBe('+442079460018')
  expect(() => normalizeChannel('phones', '2125550123')).toThrow('country code')
  expect(() => normalizeChannel('phones', '+123')).toThrow()
})
it('accepts domains as HTTPS websites, retains multiple entries and rejects unsafe URLs', () => {
  expect(normalizeChannels('urls', ['northwoodspace.io', 'https://northwoodspace.io/'])).toEqual(['https://northwoodspace.io/'])
  for (const input of ['company', 'javascript:alert(1)', 'https://user:password@example.com']) expect(() => normalizeChannel('urls', input)).toThrow()
})
