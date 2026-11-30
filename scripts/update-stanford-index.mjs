// Rebuild the public entry-title index from Stanford's official table of contents.
import { writeFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'

const response = await fetch('https://plato.stanford.edu/contents.html')
if (!response.ok) throw Error('Stanford table of contents unavailable')
const document = new JSDOM(await response.text()).window.document
const rows = []
for (const link of document.querySelectorAll('li > a[href^="entries/"]')) {
  const slug = /^entries\/([a-z0-9-]+)\/$/.exec(link.getAttribute('href'))?.[1]
  if (!slug) continue
  const item = link.parentElement
  const clean = text => text.trim().replace(/\s+/g, ' ')
  const localLabel = li => clean(li.querySelector(':scope > a > strong')?.textContent || li.firstChild?.textContent || '')
  const parents = []
  for (let parent = item.parentElement.closest('li'); parent; parent = parent.parentElement.closest('li')) parents.unshift(localLabel(parent))
  const term = link.querySelector('strong') ? localLabel(item) : clean(item.textContent.split('—')[0])
  if (!term || term.length > 200) continue
  rows.push([slug, [...parents, term].join(': ')])
}
if (rows.length < 1800) throw Error('Incomplete Stanford table of contents')
await writeFile(new URL('../src/reading/stanfordIndex.json', import.meta.url), '[\n' + rows.map(row => '  '+JSON.stringify(row)).join(',\n')+'\n]\n')
