// Render each package's actual Reader editor, styles, and service responses in standalone browser fixtures.
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'

const output = resolve('data/design-review')
await mkdir(output, { recursive: true })
const dir = await mkdtemp(join(output, 'reader-'))
const builds = { baseline: resolve(process.argv[2] || '/Applications/Worldview.app', 'Contents/Resources/app/runtime'), candidate: process.argv[3] ? resolve(process.argv[3], 'Contents/Resources/app/runtime') : process.cwd() }
const pages = {}
for (const [label, root] of Object.entries(builds)) {
  const load = name => import(pathToFileURL(join(root, 'server', name)).href)
  const { openWorldDb } = await load('worldDb.ts')
  const { readerOrganization } = await load('readerOrganization.ts')
  const db = openWorldDb(':memory:')
  const models = {}
  try {
    const create = (collection, record) => db.crm.command({ operation: 'create', collection, record, requestId: randomUUID() })
    db.putSettings({ T0: 1, yPerYear: 12, stepsPerYear: 600, physicsSeed: 42, qualityTier: 'auto', firstRunComplete: true, lastBackupAt: null, autoBackupEnabled: false, createdAt: 1, schemaVersion: 1 })
    create('people', { id: 'ada', fullName: 'Ada Example', jobTitle: 'Researcher', profileCaptureIds: ['profile'],
      affiliations: [
        ...['Co-Founder & CEO','Co-Founder and Chief Executive Officer','Board Member'].map((role,index) => ({
          id:'job-'+index, kind:'employment', current:true, organization:'Thinking Machines Lab', role, evidence:[],
        })),
        { id: 'school', kind: 'education', organization: 'University of Toronto', degree: 'BA', evidence: [] }] })
    create('candidates', {id: 'profile', provider: 'profile-capture', kind: 'person', status: 'accepted', targetId: 'ada', profileCapture: {profile: {entityType: 'person', headline: 'Researcher | Columbia SEAS'}, source: { url: 'https://example.test/ada' }}})
    const request = input => readerOrganization(db.crm, 'ada', input, 1, () => {}, 'person')
    models.initial = request({})
    const source = db.crm.getSnapshot()
    for (const decision of ['confirm', 'dismiss']) {
      const clue = models.initial.educationSuggestions?.[0]
      if (clue) {
        db.crm.restoreSnapshot(source)
        models[decision] = request({ action: 'review-education', revision: models.initial.record.revision, decision, suggestionId: clue.id, requestId: randomUUID() })
      }
    }
  } finally { db.close() }
  const reader = join(root, 'extensions/worldview-reader')
  const html = await readFile(join(reader, 'popup.html'), 'utf8')
  const sheetNames = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(match => match[1])
  const css = (await Promise.all(sheetNames.map(name => readFile(join(reader, name), 'utf8')))).join('\n')
  const bundle = await rolldown({ input: join(reader, 'organization-ui.js') })
  const { output: chunks } = await bundle.generate({ format: 'iife', name: 'Reader' })
  await bundle.close()
  const markup = `<!DOCTYPE html><html lang="en"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>School review · ${label}</title><style>${css}</style><main><div id="crm-panel"><section id="quick-panel"><div class="identity"><h1>Ada Example</h1></div><div id="record-actions"><a class="record-primary">Open contact ↗</a></div><div id="organization-editor"></div></section></div></main>
<script>${chunks[0].code}</script><script>
const models = ${JSON.stringify(models).replaceAll('<', '\\u003c')};
Reader.mountOrganizationEditor(document.querySelector('#organization-editor'), {
  entityType: 'person', actionHost: document.querySelector('#record-actions'), request: async payload => {
    if (!payload.action) return models.initial;
    if (payload.action === 'review-education') return models[payload.decision];
    throw Error('This sample supports school review only.');
  }, personLink() {}, companyLink() {}, onChange() {
    requestAnimationFrame(async () => {
      await document.fonts?.ready;
      const el = document.querySelector('.crm-school-review');
      const report = { width: innerWidth, overflow: document.documentElement.scrollWidth-innerWidth, suggestion: !!el, buttonHeights: el ? [...el.querySelectorAll('button')].map(b => Math.round(b.getBoundingClientRect().height)) : [] };
      parent.postMessage(report, '*');
    });
  }
});</script></html>`
  // Exercise the packaged UI and precomputed service responses in memory. Pixel
  // measurements come only from opening the browser comparison.
  for (const decision of models.initial.educationSuggestions?.length ? ['confirm', 'dismiss'] : [null]) {
    const dom = new JSDOM(markup, { runScripts: 'dangerously', pretendToBeVisual: true, beforeParse(window) { window.crypto.randomUUID = randomUUID } })
    try {
      const doc = dom.window.document
      await new Promise(resolve => setImmediate(resolve))
      const details = doc.querySelector('section[aria-label="Details"]')
      assert.ok(details?.textContent.includes('University of Toronto'))
      if (label === 'candidate') {
        const entries = [...details.querySelectorAll('.reader-affiliation-cards article:first-child li')]
        assert.equal(entries.length,2)
        assert.ok(entries.some(entry => entry.textContent.includes('Co-Founder and Chief Executive Officer')))
        assert.ok(entries.some(entry => entry.textContent.includes('Board Member')))
      }
      const review = details.querySelector('.crm-school-review')
      if (decision) {
        assert.equal(review.querySelector('strong').textContent, 'Columbia SEAS')
        review.querySelector('summary').click()
        assert.equal(review.querySelector('details').open, true)
        assert.equal(review.querySelector('a').href, 'https://example.test/ada')
        const text = decision === 'confirm' ? 'Confirm school' : 'Dismiss'
        const action = [...review.querySelectorAll('button')].find(button => button.textContent === text)
        action.click()
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(details.querySelector('.crm-school-review'), null)
        assert.ok(details.textContent.includes('University of Toronto'))
        assert.equal([...details.querySelectorAll('.reader-company-identity')].some(item => item.textContent.includes('Columbia SEAS')), decision === 'confirm')
      } else assert.equal(review, null)
    } finally { dom.window.close() }
  }
  pages[label] = markup
}
const tiles = [320,390,480].flatMap(width => Object.keys(builds).map(label => `<section><h2>${label} · ${width} px</h2><output>Loading</output><iframe title="${label} at ${width}" width="${width}" height="620" data-build="${label}"></iframe></section>`))
await writeFile(join(dir, 'comparison.html'), `<!doctype html><meta charset="utf-8"><title>School review comparison</title><style>body{margin:16px;font:14px system-ui;color:#26322c}main{display:grid;grid-template-columns:repeat(2,max-content);gap:20px}h1{font-size:21px}h2{font-size:16px}output{display:block;margin:6px 0}iframe{border:1px solid #c6cdc6}</style><h1>School review comparison</h1><main>${tiles.join('')}</main><script>addEventListener('message', e => {const f = [...document.querySelectorAll('iframe')].find(frame => frame.contentWindow === e.source);if (f && Number.isInteger(e.data.overflow)) f.previousElementSibling.textContent = e.data.overflow + ' px overflow · ' + (e.data.suggestion ? 'suggestion · ' + e.data.buttonHeights.join(' / ') + ' px buttons' : 'no suggestion');});const pages = ${JSON.stringify(pages).replaceAll('<', '\\u003c')};for(const frame of document.querySelectorAll('iframe'))frame.srcdoc=pages[frame.dataset.build];</script>`)
console.log(join(dir, 'comparison.html'))
