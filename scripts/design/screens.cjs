// Invoked by review.mjs --screens on a new synthetic database. Leaves the evidence, closes its own window.
const { chromium } = require('playwright-core')
const { writeGallery } = require('./screen-gallery.cjs')
const { createHash } = require('node:crypto')
const { spawn } = require('node:child_process')
const { setTimeout: sleep } = require('node:timers/promises')
const axe = require.resolve('axe-core/axe.min.js')
const { mkdir, readFile, writeFile } = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')

const [origin, evidence, profile] = process.argv.slice(2)
const routes = {
  today: '.knowledge-capture textarea', library: '.library-files-layout', bookshelf: '.bookshelf',
  write: '.tiptap', people: '.crm-person-cell', todos: '.enki-compose', search: '.knowledge-search-form',
  quotes: '.quote-collection', maps: '.atlas-layout', graph: '.reading-graph', topics: '.topic-home',
  knowledge: '.maintained-index', review: '.knowledge-review', sources: '.knowledge-sources',
  vocabulary: '.study-lookup', applications: '.study-desk', explore: '.spatial-header',
}
const target = route => route === 'write' ? 'write?doc=custom-paper' : route

async function inspect() {
  if (new URL(origin).hostname !== '127.0.0.1' || !profile) throw Error('Use the disposable review runner.')
  await mkdir(evidence, { recursive: true })
  const livePortraits = process.env.WORLDVIEW_REVIEW_LIVE_PORTRAITS === '1'
  const processWindow = spawn(require('electron'), [path.join(__dirname,'screen-window.cjs'), origin, profile, evidence], { stdio:['ignore','inherit','inherit','ipc'] })
  let client
  const results = { screens: [], journeys: {} }
  const save = () => writeFile(path.join(evidence, 'screens.json'), JSON.stringify(results, null, 2))
  try {
    const deadline = Date.now() + 20000
    let port = 0
    while (!port && Date.now() < deadline && processWindow.exitCode === null) {
      try { port = Number((await readFile(path.join(profile, 'DevToolsActivePort'),'utf8')).split('\n')[0]) } catch { await sleep(80) }
    }
    if (!port) throw Error('The disposable Electron window did not expose its review port.')
    client = await chromium.connectOverCDP('http://127.0.0.1:'+port)
    const context = client.contexts()[0]
    const page = context.pages()[0] || await context.waitForEvent('page', { timeout: 10000 })
    await page.waitForURL(url => url.origin === origin,{timeout:15000,waitUntil:'domcontentloaded'})
    if (livePortraits) page.on('response', async response => {
      if (!response.url().endsWith('/thinker-portrait')) return
      const name = response.request().postDataJSON()?.name
      const result = await response.json().catch(()=>null)
      console.log('Disposable fixture portrait', name, response.status(), result?.source ?? result?.error ?? 'no match')
    })
    page.setDefaultTimeout(6000)
    page.on('dialog', d => { void (d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => {}) })
    const button = name => page.getByRole('button', { name, exact: typeof name === 'string' })
    const go = async route => {
      // Reload makes text-only changes independent and gives each route a clean first paint.
      await page.goto(origin + '/?review=' + Date.now() + '#/' + target(route),{waitUntil:'domcontentloaded'})
      await page.locator(routes[route]).first().waitFor({ state: 'visible', timeout: 15000 })
      await page.evaluate(() => document.fonts.ready.then(() => true))
    }
    const step = async (route, fn) => {
      try { await go(route); results.journeys[route] = { passed: true, ...await fn() } }
      catch (error) { results.journeys[route] = { passed: false, error: error.message.split('\n').slice(0,5).join('\n') } }
      console.log(route, results.journeys[route].passed ? 'passed' : results.journeys[route].error)
      await save()
    }
    const text = async (locator, expected) => {
      await locator.filter({ hasText: expected }).first().waitFor({ state: 'visible' })
    }
    await step('today', async () => {
      const field = page.locator('.knowledge-capture textarea')
      const draft = await field.inputValue()
      await field.focus()
      await field.evaluate(e => e.setSelectionRange(2, 5))
      await button('Open quick capture').click()
      assert.deepEqual(await field.evaluate(e => [document.activeElement === e, e.selectionStart, e.selectionEnd, e.value]), [true, 2, 5, draft])
      await field.fill('Synthetic studio note for the design review')
      await button('Save thought').click()
      await text(page.locator('.knowledge-recent-section'), 'Synthetic studio note')
      return { checked: 'Existing draft and selected range survived Quick capture. A new thought appeared under Recent captures.' }
    })
    await step('library', async () => {
      await button('Read Review notebook').click()
      await text(page.locator('main'), 'A synthetic passage.')
      const route = new URL(page.url()).hash
      await page.goBack()
      await button('Read Review notebook').waitFor()
      return { checked: 'Opened the seeded notebook from its Library card and returned to the same file list.', reader: route }
    })
    await step('bookshelf', async () => {
      await button('Add a book').click()
      await button(/Identify my copy/).click()
      await page.getByPlaceholder('The title you want to keep').fill('Two editions')
      await page.getByLabel('Authors', { exact: true }).fill(livePortraits ? 'Ari Example; Virginia Woolf' : 'Ari Example')
      const woolfPortrait = livePortraits ? page.waitForResponse(response => response.url().endsWith('/thinker-portrait') && response.request().postDataJSON()?.name==='Virginia Woolf',{timeout:45000}) : null
      await page.locator('.book-details-form button[type=submit]').click()
      await page.waitForURL(url => url.hash.includes('book=') && !url.hash.includes('new='),{waitUntil:'commit'})
      if (woolfPortrait) assert.ok((await (await woolfPortrait).json())?.portrait)
      await button('Reading notes').click()
      const chapter = page.getByLabel('Active chapter')
      const addChapter = async name => {
        await button('Add chapter').click()
        await page.getByLabel('Chapter name').fill(name)
        await button('Create chapter').click()
        await page.waitForFunction(name => document.querySelector('[aria-label="Active chapter"]')?.value === name, name)
      }
      await button('Add chapter').click()
      const viewport = page.viewportSize()
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 800 })
        const create = button('Create chapter')
        await create.scrollIntoViewIfNeeded()
        const box = await create.boundingBox()
        assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, 'Chapter action must fit the window')
        await page.screenshot({path:path.join(evidence, 'chapter-editor-' + width + '.png')})
      }
      await page.setViewportSize(viewport ?? {width:1280,height:800})
      await button('Cancel').filter({visible:true}).last().click()
      await addChapter('Labor')
      const notebook = page.locator('.book-linked-writing .tiptap')
      await notebook.fill('Keep this passage when its chapter is removed.')
      await addChapter('Work')
      await page.reload({waitUntil:'domcontentloaded'})
      await chapter.waitFor()
      assert.equal(await chapter.inputValue(), 'Work')
      await page.locator('.chapter-options summary').click()
      await button('Move up').click()
      await page.waitForFunction(() => document.querySelector('[aria-label="Active chapter"]')?.options[1].value === 'Work')
      await button('Rename chapter').click()
      await page.getByLabel('Chapter name').fill('The work')
      await button('Save name').click()
      await chapter.selectOption('Labor')
      await page.locator('.chapter-options summary').click()
      await button('Delete chapter').click()
      await button('Confirm deletion').click()
      await page.waitForFunction(() => document.querySelector('[aria-label="Active chapter"]')?.value === '')
      await text(notebook, 'Keep this passage')
      assert.deepEqual(await chapter.locator('option').allTextContents(), ['Book notes', 'The work'])
      await chapter.selectOption('The work')
      await page.waitForFunction(()=>document.querySelector('[aria-label="Active chapter"]')?.value==='The work')
      await notebook.fill('A chapter passage about judgment by ')
      await notebook.press('Control+End')
      await page.keyboard.insertText(' @@Arendt')
      await page.getByRole('option',{name:/Hannah Arendt/}).click()
      await notebook.locator('a.writing-thinker').waitFor()
      await text(page.locator('.book-linked-writing'),'Saved locally')
      await button('Close book details').click()
      await text(page.locator('.bookshelf'), 'Two editions')
      await page.reload({waitUntil:'domcontentloaded'})
      await text(page.locator('.bookshelf'), 'Two editions')
      const status = page.getByRole('combobox',{name:'Reading status for Two editions'})
      const originalSize = page.viewportSize()
      for (const [width,stage] of [[320,'reading'],[1280,'read']]) {
        await page.setViewportSize({width,height:844})
        await status.click()
        await status.press('Escape')
        await status.focus()
        if (width === 320) await status.press('r')
        else await status.selectOption(stage)
        await page.waitForFunction(stage=>document.querySelector('select[aria-label="Reading status for Two editions"]')?.value===stage,stage)
        await page.reload({waitUntil:'domcontentloaded'})
        await status.waitFor()
        assert.equal(await status.inputValue(),stage)
        await status.locator('xpath=ancestor::article').screenshot({path:path.join(evidence,'shelf-status-'+width+'.png')})
      }
      const filters=page.getByRole('group',{name:'Reading stages'})
      await filters.getByRole('button',{name:/^Read\s*\d/}).click()
      await status.selectOption('wish')
      await status.waitFor({state:'detached'})
      await filters.getByRole('button',{name:/^Wishlist/}).click()
      await status.waitFor()
      assert.equal(await status.inputValue(),'wish')
      await status.selectOption('unread')
      await status.waitFor({state:'detached'})
      await filters.getByRole('button',{name:/^Unread/}).click()
      await status.waitFor()
      assert.equal(await status.inputValue(),'unread')
      await page.setViewportSize(originalSize ?? {width:1280,height:800})
      return { checked: 'Changed reading status on the card by keyboard at 320 pixels and by selection at 1280 pixels, verified reload persistence. Entered a book manually with an author, saved it and found it again after reload.' }
    })
    await step('write', async () => {
      const editor = page.locator('.tiptap:visible').first()
      await text(editor, 'Хоёр дахь мөр.')
      const appearance = await editor.evaluate(e => ({ font: getComputedStyle(e).fontFamily, size: getComputedStyle(e).fontSize, leading: getComputedStyle(e).lineHeight, width: e.clientWidth }))
      await editor.press('Control+End')
      await page.mouse.move(1,1)
      await page.keyboard.insertText(' @@arendt')
      await page.getByRole('option', {name: /Hannah Arendt/}).waitFor()
      await page.keyboard.press('Enter')
      await editor.locator('a.writing-thinker').waitFor()
      await page.keyboard.insertText(' Printed design fixture.')
      await text(editor, 'Printed design fixture.')
      await page.waitForFunction(()=>document.querySelector('.writing-studio')?.textContent.includes('Saved locally'),{timeout:8000})
      await page.reload({waitUntil:'domcontentloaded'})
      const thinker = editor.locator('a.writing-thinker')
      await thinker.waitFor()
      assert.equal(await thinker.textContent(), 'Hannah Arendt')
      const thinkerHref = await thinker.getAttribute('href')
      const writingUrl = page.url()
      await thinker.focus()
      await thinker.press('Enter')
      await page.waitForURL(url => url.hash === thinkerHref, {waitUntil:'commit'})
      const references=page.getByRole('region',{name:'Concept backlinks'})
      await references.getByRole('button',{name:/Writing mentions/}).click()
      const chapterPassage=references.getByRole('link').filter({hasText:'A chapter passage about judgment'})
      await text(chapterPassage,'Two editions · The work')
      const passageSize=page.viewportSize()
      for(const width of [320,1280]) {
        await page.setViewportSize({width,height:800})
        await references.screenshot({path:path.join(evidence,'thinker-passages-'+width+'.png')})
      }
      await page.setViewportSize(passageSize ?? {width:1280,height:800})
      await chapterPassage.click()
      await page.locator('.book-linked-writing .ProseMirror-selectednode.writing-thinker').waitFor()
      assert.equal(await page.getByLabel('Active chapter').inputValue(),'The work')
      await page.goBack()
      await references.getByRole('button',{name:/Writing mentions/}).click()
      await references.getByRole('link').filter({hasText:'Printed design fixture.'}).click()
      await page.locator('.writing-studio .ProseMirror-selectednode.writing-thinker').waitFor()
      await page.goBack()
      const portrait = page.getByRole('img', {name:'Portrait of Hannah Arendt'})
      await portrait.waitFor()
      assert.ok(await portrait.evaluate(img => img.decode().then(() => img.naturalWidth > 0)))
      await page.getByLabel('Portrait of Hannah Arendt', {exact:true}).setInputFiles(path.join(__dirname,'../../public/portraits/hannah-arendt.jpg'))
      await button('Restore original portrait').waitFor()
      await page.reload({waitUntil:'domcontentloaded'})
      await button('Restore original portrait').click()
      await page.getByRole('link',{name:'Portrait source'}).waitFor()
      const notebook=page.getByRole('region',{name:'Profile notebook'})
      await notebook.getByRole('button',{name:'Add note'}).click()
      await notebook.getByLabel('Note',{exact:true}).fill('Compare the two passages.')
      await button('Save note').click()
      await button('Add relationship').click()
      await notebook.getByLabel('Person or thinker').fill('Edmund Husserl')
      await notebook.getByLabel('How are they connected?').fill('Compare their accounts of experience.')
      await button('Save relationship').click()
      await notebook.getByRole('link',{name:'Edmund Husserl'}).click()
      await notebook.getByRole('link',{name:'Hannah Arendt'}).click()
      await page.reload({waitUntil:'domcontentloaded'})
      await text(notebook,'Compare the two passages.')
      await text(notebook,'Compare their accounts of experience.')
      await notebook.getByRole('button',{name:'Edit note',exact:true}).focus()
      await page.keyboard.press('Enter')
      await notebook.locator('textarea').fill('Revised reading note.')
      await button('Save note').click()
      await text(notebook,'Revised reading note.')
      await notebook.getByRole('link',{name:'Edmund Husserl'}).click()
      const husserlNotebook=notebook.filter({has:page.getByRole('link',{name:'Hannah Arendt',exact:true})})
      await husserlNotebook.waitFor()
      assert.equal(await notebook.count(),1)
      await husserlNotebook.getByRole('button',{name:'Edit relationship'}).click()
      await husserlNotebook.locator('textarea').fill('A revised comparison.')
      await button('Save relationship').click()
      await notebook.getByRole('link',{name:'Hannah Arendt'}).click()
      await text(notebook,'A revised comparison.')
      await button('Add note').click()
      await notebook.locator('textarea').fill('Compare intentionality with @@Edmund')
      await notebook.getByRole('option',{name:'Edmund Husserl'}).waitFor()
      const originalViewport=page.viewportSize()
      for(const width of [320,1280]) {
        await page.setViewportSize({width,height:800})
        await notebook.locator('.note-thinkers').screenshot({path:path.join(evidence,'profile-mention-picker-'+width+'.png')})
      }
      await page.setViewportSize(originalViewport ?? {width:1280,height:800})
      await notebook.locator('textarea').press('Enter')
      await button('Save note').click()
      await notebook.locator('a.profile-mention').click()
      const incoming=page.getByRole('region',{name:'Mentioned in profile notes'})
      await text(incoming,'Compare intentionality with Edmund Husserl')
      await page.reload({waitUntil:'domcontentloaded'})
      await incoming.getByRole('link',{name:'Hannah Arendt’s note'}).click()
      const original=notebook.locator('article.is-linked-note').filter({hasText:'Compare intentionality'})
      await original.getByRole('button',{name:'Edit note'}).click()
      await notebook.locator('textarea').fill('A comparison without a mention.')
      await button('Save note').click()
      await text(notebook,'A comparison without a mention.')
      await notebook.locator('a.profile-mention').waitFor({state:'detached'})
      await notebook.getByRole('link',{name:'Edmund Husserl',exact:true}).click()
      await page.getByRole('heading',{name:'Edmund Husserl',exact:true}).waitFor()
      assert.equal(await incoming.count(),0)
      await button('Add note').click()
      await notebook.locator('textarea').fill('Contrast judgment with @@Hannah')
      await notebook.getByRole('option',{name:'Hannah Arendt'}).waitFor()
      await notebook.locator('textarea').press('Enter')
      await button('Save note').click()
      await text(notebook,'Contrast judgment with Hannah Arendt')
      await button('Add relationship').click()
      await notebook.getByLabel('Person or thinker').fill('Karl Marx')
      await notebook.getByLabel('How are they connected?').fill('Compare their accounts of labor.')
      await button('Save relationship').click()
      await notebook.getByRole('link',{name:'Karl Marx',exact:true}).waitFor()
      await page.goto(writingUrl, {waitUntil:'domcontentloaded'})
      await thinker.waitFor()
      await button('Preview').click()
      await text(page.locator('main'), 'Printed design fixture.')
      const pdf = new Promise((resolve,reject) => {
        const timeout = setTimeout(() => reject(Error('Printing did not finish.')), 12000)
        processWindow.once('message', message => { clearTimeout(timeout); message.error ? reject(Error(message.error)) : resolve(message) })
      })
      processWindow.send('print')
      await pdf
      return { checked: 'Edited mixed-script text in the customized notebook, opened preview, and printed a PDF.', appearance }
    })
    await step('people', async () => {
      await button(/Design compact/).click()
      const rail = page.locator('.crm-nav')
      await button('Panel layout').click()
      const width = page.getByLabel('People group rail width')
      await width.focus(); await width.press('End')
      await page.getByLabel('Show groups').uncheck()
      assert.equal(await rail.isVisible(), false)
      await page.keyboard.press('Escape')
      await page.reload({waitUntil:'domcontentloaded'})
      await page.locator('.crm-person-cell').first().waitFor()
      assert.equal(await rail.isVisible(), false)
      await button('Panel layout').click()
      await page.getByLabel('Show groups').check()
      assert.equal(await width.inputValue(), '300')
      const measured = await rail.evaluate(e => e.getBoundingClientRect().width)
      assert.equal(measured,300)
      await page.keyboard.press('Escape')
      const checkbox = page.getByRole('checkbox', { name: 'Select Ari Example', exact: true })
      await checkbox.focus(); await checkbox.press('Space'); assert.ok(await checkbox.isChecked())
      const name = page.locator('.crm-person-cell').filter({ hasText: 'Ari Example' })
      await name.click()
      await button('Add school').click()
      const school = page.getByRole('combobox', { name:'School or organization' })
      assert.ok(await school.evaluate(e => e === document.activeElement))
      await school.fill('Review School')
      await button('Save affiliation').click()
      await text(page.locator('.crm-affiliation-boxes'), 'Review School')
      await page.getByRole('tab',{name:'Activity'}).click()
      await text(page.locator('.person-source-profile'), 'Two editions')
      await button('Close contact').click()
      assert.ok(await name.evaluate(e => e === document.activeElement))
      await page.evaluate(async () => {
        for (const [collection,record] of [
          ['people',{fullName:'Fiona Harlow'}],['people',{fullName:'Fiona Harlowe'}],
          ['people',{fullName:'Owen Reeves',emails:['owen@example.test']}],['people',{fullName:'Owen R.',emails:['owen@example.test']}],
          ['companies',{name:'Lunar Workshop Inc'}],['companies',{name:'Lunar Workshop LLC'}]
        ]) {
          const response = await fetch('/api/crm/command',{method:'POST',headers:{'content-type':'application/json','x-wv-client':'people-workspace'},body:JSON.stringify({requestId:crypto.randomUUID(),operation:'create',collection,record})})
          if (!response.ok) throw Error(await response.text())
        }
      })
      await button('Suggestions').click()
      const candidate = page.locator('.crm-review-list article').filter({hasText:'Fiona Harlow'})
      const initialSize = page.viewportSize()
      for (const width of [320,1280]) {
        await page.setViewportSize({width,height:800})
        await page.screenshot({path:path.join(evidence,'merge-suggestions-'+width+'.png')})
      }
      await page.setViewportSize(initialSize ?? {width:1280,height:800})
      await candidate.getByRole('button',{name:'Keep separate'}).click()
      await candidate.waitFor({state:'detached'})
      await button('Refresh').click()
      const owen = page.locator('.crm-review-list article').filter({hasText:'Owen Reeves'})
      await owen.getByRole('button',{name:'Review merge'}).click()
      await button('Merge into selected profile').click()
      await owen.waitFor({state:'detached'})
      const lunar = page.locator('.crm-review-list article').filter({hasText:'Lunar Workshop'})
      await lunar.getByRole('button',{name:'Review merge'}).click()
      await button('Merge 2 companies').click()
      await lunar.waitFor({state:'detached'})
      await page.reload({waitUntil:'domcontentloaded'})
      await page.getByText('No matching profiles to review.').waitFor()
      await rail.getByRole('button',{name:/All people/}).click()
      return { checked: 'Group rail width and visibility survived reload. Space checked a contact. Added a school, then closed back to the invoking name.', railWidth: measured }
    })
    await step('todos', async () => {
      const input = page.getByLabel('New task', { exact:true })
      await input.fill('Review the first draft'); await input.press('Enter')
      const check = page.getByRole('checkbox', { name:'Mark Review the first draft complete' })
      await button('Edit Review the first draft').click()
      assert.equal(await check.count(), 0)
      await page.getByLabel('Edit task').press('Escape')
      assert.equal(await check.isChecked(), false)
      await check.click()
      await page.locator('.enki-completed summary').click()
      await page.getByRole('checkbox', { name:'Mark Review the first draft incomplete' }).click()
      await check.waitFor()
      assert.equal(await check.isChecked(), false)
      return { checked:'Created with Enter, edited by title, completed by checkbox, reopened completed history, and restored the task.' }
    })
    await step('search', async () => {
      const field = page.locator('#knowledge-search')
      await field.fill('Boltzmann')
      await text(page.locator('.knowledge-search-view'), /Boltzmann/i)
      await field.fill('no-such-record-qjx928')
      await text(page.locator('.knowledge-search-view'), /no .*match|no .*result|couldn.t find/i)
      await field.fill('Boltzmann')
      return { checked: 'Searched seeded source text, then submitted a unique term and verified the empty results state.' }
    })
    await step('quotes', async () => {
      await button('Add quote').click()
      await page.getByLabel('Quoted words').fill('A passage to keep — Монгол.')
      await button('Enter manually').click()
      await page.getByLabel('Source title or article URL').fill('Review notebook')
      await button('Save quote').click()
      await text(page.locator('.quote-card'), 'A passage to keep')
      await page.reload({waitUntil:'domcontentloaded'})
      await text(page.locator('.quote-card'), 'A passage to keep')
      return { checked:'Saved a mixed-script quotation with a manual source title and found both in the reopened collection.' }
    })
    await step('maps', async () => {
      await button('Zoom in').click(); await button('Zoom out').click()
      await button('Globe').click(); await button('Map').click()
      await button('Visits').click()
      const state = await button('Visits').getAttribute('aria-pressed')
      assert.equal(state,'true')
      return { checked:'Operated both zoom controls, switched Map → Globe → Map and selected the Visits filter.' }
    })
    await step('topics', async () => {
      await page.getByPlaceholder('A new idea to explore…').fill('Studio observations')
      await button('Create topic').click()
      await text(page.locator('.topic-home-heading'), 'Studio observations')
      await page.reload({waitUntil:'domcontentloaded'})
      await text(page.locator('.topic-home-heading'), 'Studio observations')
      return { checked:'Created and reopened a topic through the Topics screen.' }
    })
    await step('graph', async () => {
      await button('All nodes').click(); await button('Zoom in graph').click(); await button('Fit graph to view').click()
      await page.locator('summary').filter({hasText:'Browse nodes'}).click()
      await text(page.locator('.reading-graph'), 'Studio observations')
      const longNode=page.locator('[data-graph-node][aria-description]').first()
      const visibleTitle=await longNode.locator('.reading-graph-node-label').textContent()
      assert.ok((await longNode.getAttribute('aria-label')).startsWith(visibleTitle))
      await longNode.focus()
      await longNode.press('Enter')
      await text(page.locator('.reading-graph-inspector'),await longNode.getAttribute('aria-description'))
      const arendt=page.locator('[data-graph-node]').filter({has:page.locator('.reading-graph-node-label',{hasText:'Hannah Arendt'})})
      await arendt.click()
      const inspector=page.getByRole('complementary',{name:'Graph details'})
      await inspector.getByRole('img',{name:'Portrait of Hannah Arendt'}).waitFor()
      assert.ok(await arendt.locator('image').count())
      const husserl=page.locator('[data-graph-node][aria-label^="Edmund Husserl,"]')
      const marx=page.locator('[data-graph-node][aria-label^="Karl Marx,"]')
      const stage=page.locator('.reading-graph-stage')
      const graphSize=page.viewportSize()
      for (const width of [320,1280]) {
        await page.setViewportSize({width,height:844})
        await arendt.locator('image').waitFor()
        await husserl.locator('image').waitFor()
        await stage.locator('[data-graph-node].has-label').nth(1).waitFor()
        assert.equal(await stage.locator('[data-graph-node]').count(),2)
        await stage.screenshot({path:path.join(evidence,'thinker-neighborhood-'+width+'.png')})
        await inspector.screenshot({path:path.join(evidence,'thinker-graph-'+width+'.png')})
        assert.ok(await inspector.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      }
      await page.setViewportSize(graphSize ?? {width:1280,height:800})
      await husserl.click()
      await inspector.getByRole('heading',{name:'Edmund Husserl',exact:true}).waitFor()
      await marx.locator('image').waitFor()
      await marx.focus()
      await marx.press('Enter')
      await inspector.getByRole('heading',{name:'Karl Marx',exact:true}).waitFor()
      await button('Back to previous graph node').click()
      await inspector.getByRole('heading',{name:'Edmund Husserl',exact:true}).waitFor()
      await inspector.getByRole('button',{name:'Explore Hannah Arendt’s connections'}).click()
      await inspector.getByRole('heading',{name:'Hannah Arendt',exact:true}).waitFor()
      const graphUrl=page.url()
      const passages=inspector.getByRole('region',{name:'Mentioned passages'})
      await passages.getByRole('link').filter({hasText:'Contrast judgment with Hannah Arendt'}).focus()
      await page.keyboard.press('Enter')
      await text(page.locator('.thinker-notebook article.is-linked-note'),'Contrast judgment with Hannah Arendt')
      await page.goto(graphUrl)
      await passages.getByRole('link').filter({hasText:'A chapter passage about judgment'}).click()
      await page.locator('.book-linked-writing .ProseMirror-selectednode.writing-thinker').waitFor()
      await page.goto(graphUrl)
      await passages.getByRole('link').filter({hasText:'Printed design fixture.'}).click()
      await page.locator('.writing-studio .ProseMirror-selectednode.writing-thinker').waitFor()
      await page.goto(graphUrl)
      await inspector.getByRole('region',{name:'Thinker relationships'}).getByRole('link',{name:/Edmund Husserl/}).click()
      await page.getByRole('heading',{name:'Edmund Husserl',exact:true}).waitFor()
      return { checked:'Switched graph scope, zoomed and reset, selected a long label by keyboard, and opened Arendt’s chapter mention, writing mention and linked Husserl profile from the portrait node.' }
    })
    await step('knowledge', async () => {
      await button('New page').click()
      await page.getByLabel('Page title', {exact:true}).fill('Studio design notes')
      await page.getByPlaceholder('Start with your own wording, or leave this empty for an evidence draft').fill('Keep this original wording.')
      await page.locator('.maintained-detail button[type=submit]').click()
      await text(page.locator('.maintained-page-list'), 'Studio design notes')
      const search = page.getByPlaceholder('Title, subject or question')
      await search.fill('NoSuchPage928'); await button('Clear search').click()
      await text(page.locator('.maintained-page-list'), 'Studio design notes')
      return { checked: 'Created a knowledge page and recovered it from a no-match filter using Clear search.' }
    })
    await step('review', async () => {
      await button('Reject').first().click()
      await button(/^Rejected/i).click()
      await page.locator('.knowledge-review article').first().waitFor()
      return { checked:'Rejected a synthetic proposal, switched to rejected history and found the entry.' }
    })
    await step('sources', async () => {
      const toggler = page.locator('summary').filter({hasText:'Source access'}).first()
      await toggler.click()
      assert.ok(await toggler.evaluate(e=>e.parentElement.open))
      await button('Refresh connection status').click()
      const folder = path.join(evidence,'vault-fixture')
      await mkdir(folder,{recursive:true})
      await writeFile(path.join(folder,'Seminar notebook.md'),'# Seminar notebook\nDiscuss [[Hannah Arendt]] and [[Simone de Beauvoir]] on public life.')
      await page.getByLabel('Choose folder to import').first().setInputFiles(folder)
      await button('Import folder').first().waitFor({state:'attached'})
      await page.evaluate(()=>{ location.hash='#/topics' })
      await page.getByRole('navigation',{name:'Your topics'}).getByRole('link',{name:/Hannah Arendt/}).click()
      await text(page.locator('.person-source-profile'), 'Seminar notebook')
      for (const width of [320,1280]) {
        await page.setViewportSize({width,height:800})
        await page.screenshot({path:path.join(evidence,'thinker-profile-'+width+'.png')})
      }
      if (livePortraits) {
        const bookAuthor = page.getByRole('navigation',{name:'Your topics'}).getByRole('link',{name:/Virginia Woolf/})
        await bookAuthor.waitFor({timeout:45000})
        await bookAuthor.click()
        await page.getByRole('img',{name:'Portrait of Virginia Woolf'}).waitFor()
        const authorLink = page.getByRole('navigation',{name:'Your topics'}).getByRole('link',{name:/Simone de Beauvoir/})
        await authorLink.waitFor({timeout:45000})
        await authorLink.click()
        const discovered=page.getByRole('img',{name:'Portrait of Simone de Beauvoir'})
        await discovered.waitFor()
        assert.ok((await discovered.getAttribute('src')).startsWith('data:image/webp;base64,'))
        await page.reload({waitUntil:'domcontentloaded'})
        await discovered.waitFor()
      }
      return { checked:'Opened source-access details and refreshed the local connection status.' }
    })
    await step('vocabulary', async () => {
      await page.getByPlaceholder('Enter a word or phrase…').fill('гэр')
      await button('Look up').click()
      await text(page.locator('.study-lookup [role=status]'), 'Saved to vocabulary')
      await text(page.locator('.study-lookup article h3'), 'гэр')
      await page.reload({waitUntil:'domcontentloaded'})
      await text(page.locator('.study-desk'), 'гэр')
      return { checked:'Looked up a Mongolian Cyrillic term, then reopened Vocabulary and verified the stored spelling.' }
    })
    await step('applications', async () => {
      await button('Capture application').click()
      await page.getByLabel('opportunity',{exact:true}).fill('Design residency')
      await page.getByLabel('organization',{exact:true}).fill('Review studio')
      await button('Add question').click()
      const row = page.locator('.application-answer-review').last()
      await row.locator('textarea,input').first().fill('What are you studying?')
      await row.locator('textarea,input').nth(1).fill('How people read.')
      await button('Add question').click()
      await row.locator('textarea,input').nth(2).fill('Preferred contact method?')
      await row.locator('textarea,input').nth(3).fill('Email')
      await button('🏛️ Philosophy').click()
      await button('🔬 Research').click()
      await button('Save application').click()
      await page.reload({waitUntil:'domcontentloaded'})
      await text(page.locator('.study-desk'), 'Design residency')
      const card = page.locator('.study-application-card').filter({hasText:'Design residency'})
      await text(card, '🏛️ Philosophy')
      await card.getByRole('button', {name:'Remove 🔬 Research'}).click()
      await card.getByRole('button', {name:'Remove 🔬 Research'}).waitFor({state:'detached'})
      await card.getByRole('button', {name:'＋ Add tag'}).click()
      await card.getByLabel('Custom tag').fill('Classics')
      await card.getByLabel('Custom tag').press('Enter')
      await card.getByRole('button', {name:'Remove Classics'}).waitFor()
      await page.reload({waitUntil:'domcontentloaded'})
      await card.getByRole('button', {name:'Remove Classics'}).waitFor()
      assert.equal(await card.locator('.application-revision').count(), 1)
      assert.equal(await card.locator('details').evaluate(el => el.open), false)
      assert.equal(await card.locator('.application-tag').count(), 2)
      await button('Capture application').click()
      await page.getByLabel('opportunity',{exact:true}).fill('Orbital residency')
      await page.getByLabel('organization',{exact:true}).fill('Orbit')
      await button('Add question').click()
      await row.locator('textarea,input').first().fill('Mission?')
      await row.locator('textarea,input').nth(1).fill('Spaceflight')
      await page.locator('.application-tag-editor').getByRole('button',{name:'🔭 Space'}).click()
      await button('Save application').click()
      const orbital = page.locator('.study-application-card').filter({hasText:'Orbital residency'})
      await orbital.waitFor()
      const filters = page.getByRole('group', {name:'Filter applications by tag'})
      await filters.getByRole('button', {name:'🏛️ Philosophy'}).focus()
      await page.keyboard.press('Enter')
      assert.equal(await filters.getByRole('button', {name:'🏛️ Philosophy'}).getAttribute('aria-pressed'), 'true')
      await orbital.waitFor({state:'detached'})
      await card.waitFor()
      for (const visible of await page.locator('.study-application-card').all()) {
        assert.ok(await visible.getByRole('button', {name:'Remove 🏛️ Philosophy'}).count())
      }
      await filters.getByRole('button', {name:'All applications'}).click()
      await orbital.waitFor()
      await card.locator('summary').click()
      assert.equal(await card.locator('.application-question').first().evaluate(el => getComputedStyle(el).fontStyle), 'italic')
      const view = page.viewportSize()
      for (const width of [1280, 320]) {
        await page.setViewportSize({width,height:800})
        await page.screenshot({path:path.join(evidence, 'application-answers-' + width + '.png')})
      }
      await page.setViewportSize(view ?? {width:1280,height:800})
      if (await card.locator('.study-answer:visible').count() !== 2) throw Error('Expected two answers inside one application.')
      return { checked:'Reopened one application with both answers under its summary.' }
    })
    await step('explore', async () => {
      await page.getByLabel('Find a graph node').fill('Studio')
      await page.getByRole('link', {name:'2D graph',exact:true}).click()
      await page.locator('.reading-graph').waitFor()
      await page.goBack({waitUntil:'domcontentloaded'})
      await page.locator('.spatial-header').waitFor()
      await page.getByRole('link', {name:'Workspace'}).click()
      await page.locator(routes.today).waitFor()
      return { checked:'Used the 2D graph and node search, then followed Workspace back to Today.' }
    })
    for (const [width,height,scale,colorScheme] of [[1280,800,1,'light'],[320,844,1,'light'],[320,844,2,'dark'],[1280,800,2,'dark']]) {
      await page.setViewportSize({ width,height })
      await page.emulateMedia({ colorScheme, reducedMotion:'reduce' })
      for (const route of Object.keys(routes)) {
        const screen = { route,width,height,textScale:scale,theme:colorScheme }
        results.screens.push(screen)
        try {
          await go(route)
          if (scale === 2) await page.evaluate(() => {
            const elements = [document.body,...document.body.querySelectorAll('*')].filter(el=>el instanceof HTMLElement)
            const sizes = elements.map(el=>getComputedStyle(el).fontSize)
            elements.forEach((el,i)=>el.style.setProperty('font-size',parseFloat(sizes[i])*2+'px','important'))
          })
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
          const measures = await page.evaluate(() => {
            const scope = document.querySelector('main') || document.body
            const controls = [...scope.querySelectorAll('button,summary,input,select,textarea,a')].filter(el=>el.checkVisibility({visibilityProperty:true}) && !el.closest('[inert]') && el.clientWidth)
            function isClipped(el) {
              const b=el.getBoundingClientRect()
              if(b.right<=innerWidth+1&&b.left>=-1)return false
              for(let p=el.parentElement;p&&p!==document.body;p=p.parentElement) {
                if(['auto','scroll'].includes(getComputedStyle(p).overflowX)&&p.scrollWidth>p.clientWidth+1&&p.getBoundingClientRect().right<=innerWidth+1)return false
              }
              return true
            }
            return { viewport:innerWidth, renderedTheme:document.querySelector('.knowledge-workbench')?.dataset.theme, overflow:document.documentElement.scrollWidth-innerWidth,
              heading: [...scope.querySelectorAll('h1,h2,h3')].find(el=>el.checkVisibility({visibilityProperty:true}))?.textContent,
              outsideViewport: controls.filter(isClipped).map(el=>(el.getAttribute('aria-label')||el.textContent||el.title||el.placeholder||el.tagName).trim().slice(0,80)).slice(0,25) }
          })
          Object.assign(screen,measures)
          if (route==='graph' || width===1280 && scale===1) {
            await page.addScriptTag({ path:axe })
            screen.accessibility = await page.evaluate(async () => {
              const result=await window.axe.run(document, { runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},resultTypes:['violations'] })
              return result.violations.map(issue=>({ id:issue.id,impact:issue.impact,nodes:issue.nodes.map(n=>({ selector:n.target,detail:n.failureSummary })).slice(0,12),total:issue.nodes.length }))
            })
          }
          screen.image = [route,width,scale,colorScheme].join('-')+'.png'
          await page.screenshot({path:path.join(evidence,screen.image),timeout:12000})
        } catch (error) { screen.error=error.message.slice(0,280) }
        await save()
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await go('today')
    const saveButton = button('Save thought')
    const actions = saveButton.locator('..')
    const sample = async () => ({
      x: (await saveButton.boundingBox()).x,
      image: createHash('sha256').update(await actions.screenshot()).digest('hex'),
    })
    const original = await sample()
    const injected = await page.addStyleTag({ content: '.knowledge-save-thought { transform: translateX(-24px) !important }' })
    try {
      const shifted = await sample()
      assert.equal(original.x - shifted.x, 24)
      assert.notEqual(original.image, shifted.image)
      results.visualRegression = { reference: original, intentionalShift: shifted, cssPixels: 24 }
    } finally { await injected.evaluate(element => element.remove()) }
    const restored = await sample()
    assert.equal(restored.x, original.x)
    assert.equal(restored.image, original.image)
    results.visualRegression.restored = true
  } finally { try { await client?.close() } finally { processWindow.kill(); await save() } }
  await writeGallery(evidence)
  const failed = Object.values(results.journeys).filter(j => !j.passed).length +
    results.screens.filter(s => s.error || s.overflow || s.outsideViewport?.length || s.accessibility?.length ||
      (s.renderedTheme && s.renderedTheme !== s.theme)).length
  if (failed) throw Error(failed + ' interactions, screen measurements or accessibility scans require review. See screens.json.')
}
inspect().catch(error=>{console.error(error.message);process.exitCode=1})
