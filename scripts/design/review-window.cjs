// Only opened by the fixture runner. The temporary profile never opens a live workspace.
const { app, BrowserWindow, nativeTheme } = require('electron')
const { once } = require('node:events')
const { writeFile } = require('node:fs/promises')
const { join } = require('node:path')
const [origin, output, profile] = process.argv.slice(2)
if (new URL(origin).hostname !== '127.0.0.1' || !profile || !output) throw new Error('Missing isolated fixture')
app.setPath('userData', profile)
app.disableHardwareAcceleration()

async function review() {
  const win = new BrowserWindow({ show: false, width: 1280, height: 800, useContentSize: true, webPreferences: { backgroundThrottling: false, sandbox: true } })
  const web = win.webContents
  web.session.webRequest.onBeforeRequest((request, done) => {
    const address = new URL(request.url)
    done({ cancel: address.protocol.startsWith('http') && address.origin !== origin })
  })
  const run = (fn, ...args) => web.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  async function waitFor(fn) {
    const until = Date.now() + 15000
    const test = 'Boolean((' + fn.toString() + ')())'
    while (!await web.executeJavaScript(test)) {
      if (Date.now() >= until) throw new Error('Timed out waiting for ' + fn)
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
  const measurements = [], routeTimes = []
  async function frame(label) {
    await run(async () => { await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))) })
    const metrics = await run(() => {
      const box = el => {
        if (!el || !el.getClientRects().length) return null
        const { x, y, width, height } = el.getBoundingClientRect(), css = getComputedStyle(el)
        return { x, y, width, height, family: css.fontFamily, size: css.fontSize, weight: css.fontWeight, leading: css.lineHeight, tracking: css.letterSpacing }
      }
      const one = selector => box(document.querySelector(selector))
      const tableScroll = document.querySelector('.crm-table-scroll')
      return { viewport: [innerWidth, innerHeight], theme: document.querySelector('[data-theme]')?.dataset.theme,
        deviceScale: devicePixelRatio, agent: navigator.userAgent,
        overflow: document.documentElement.scrollWidth - innerWidth, title: one('.knowledge-top h1'), continue: one('#today-continue-title'),
        navigation: one('#workspace-navigation'), groupTitle: one('.crm-people-heading h2'), portrait: one('.crm-person-cell > :first-child'),
        text: one('.crm-person-cell'), mono: one('.knowledge-top kbd'), tableOverflow: tableScroll ? tableScroll.scrollWidth - tableScroll.clientWidth : null,
        columns: [...document.querySelectorAll('.crm-table th')].map(el => ({ title: el.textContent.trim(), sort: el.getAttribute('aria-sort') })),
        truncated: [...document.querySelectorAll('.crm-table td span')].filter(el => el.clientWidth && el.scrollWidth > el.clientWidth).map(el => el.textContent.trim()).slice(0, 8),
        roster: one('.crm-table-scroll'), firstRow: one('.crm-table tbody tr'), save: one('.knowledge-save-thought'), expand: one('.knowledge-expand-thought'),
        editor: one('.tiptap'), recentItemsVisible: [...document.querySelectorAll('.knowledge-record-list button')].filter(el => { const b = box(el); return b && b.y >= 0 && b.y + b.height <= innerHeight }).length,
        focus: document.activeElement.getAttribute('aria-label') || document.activeElement.getAttribute('title') || document.activeElement.id || document.activeElement.tagName,
        focusRow: document.activeElement.closest('tr[data-entity-id]')?.dataset.entityId ?? null }
    })
    measurements.push({ label, ...metrics })
    await writeFile(join(output, 'geometry.json'), JSON.stringify(measurements, null, 2))
    await writeFile(join(output, label + '.png'), (await web.capturePage()).toPNG())
  }
  for (const theme of ['light', 'dark']) {
    nativeTheme.themeSource = theme
    for (const [width, height] of [[1280,800], [1440,900], [1024,768], [390,844], [320,844]]) {
      win.setContentSize(width, height)
      for (const route of ['today', 'people']) {
        const started = performance.now()
        await win.loadURL(origin + '/#/' + route)
        if (route === 'today') await waitFor(() => document.querySelector('#knowledge-thought')?.value === 'A first draft on Today.')
        else await waitFor(() => document.querySelector('.crm-table .crm-person-cell'))
        await run(async () => { await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))) })
        routeTimes.push({ route, theme, width, height, ms: performance.now() - started })
        await frame([route, theme, width].join('-'))
      }
    }
  }
  win.setContentSize(1280, 800)
  await win.loadURL(origin + '/#/people')
  for (const density of ['compact', 'comfortable']) {
    await waitFor(() => document.querySelector('button[title="Design comfortable"]'))
    await web.executeJavaScript('document.querySelector(' + JSON.stringify('button[title="Design ' + density + '"]') + ').click()')
    await waitFor(() => document.querySelector('.crm-group-cover') && document.querySelector('.crm-person-cell'))
    await frame('group-' + density)
    if (density === 'compact') {
      for (const [index, view] of ['names', 'roles', 'names', 'roles'].entries()) {
        await run(id => {
          const select = document.querySelector('.crm-view-select')
          select.value = id
          if (select.value !== id) throw new Error('Missing saved view ' + id)
          select.dispatchEvent(new Event('change', { bubbles: true }))
        }, view)
        await waitFor(() => document.querySelector('.crm-table[aria-busy="false"] .crm-person-cell'))
        await frame('saved-view-' + index + '-' + view)
      }
    }
  }
  await run(() => {
    localStorage.setItem('worldview.pane-layout.v1', JSON.stringify({ navigation: { side: 'right', width: 236 }, files: { side: 'left', width: 200 } }))
    localStorage.setItem('worldview.sidebar-order.v1', JSON.stringify(['people', 'today', 'write', 'library']))
  })
  await win.loadURL(origin + '/#/write?doc=custom-paper')
  const reloaded = once(web, 'did-finish-load')
  web.reload()
  await reloaded
  await waitFor(() => document.querySelector('.tiptap')?.textContent.includes('Хоёр дахь мөр.'))
  await frame('custom-writing')
  const writing = await run(() => {
    const el = document.querySelector('.tiptap')
    return { text: el.textContent, family: getComputedStyle(el).fontFamily, size: getComputedStyle(el).fontSize, lineHeight: getComputedStyle(el).lineHeight }
  })
  if (!writing.text.includes('Хоёр дахь мөр.')) throw new Error('The custom writing fixture lost its original text.')
  await win.loadURL(origin + '/#/people')
  await waitFor(() => document.querySelector('.crm-person-cell'))
  win.show()
  web.focus()
  await run(() => document.querySelector('.crm-person-cell').focus())
  await frame('01-roster-focus')
  const send = (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode, modifiers })
  }
  send('N', ['control', 'shift'])
  await waitFor(() => document.activeElement?.tagName === 'TEXTAREA')
  await frame('02-capture-open')
  send('Escape')
  await waitFor(() => !document.querySelector('.knowledge-companion'))
  await frame('03-capture-dismissed')
  const before = measurements.find(entry => entry.label === '01-roster-focus')
  const after = measurements.at(-1)
  if (after.focus !== before.focus || after.focusRow !== before.focusRow) throw new Error('Keyboard capture did not restore its opening focus.')
  await run(() => {
    const input = document.querySelector('input[aria-label="Search contacts"]')
    input.focus()
    window.rosterLatency = []
    let started = 0
    input.addEventListener('keydown', () => { started = performance.now() })
    input.addEventListener('input', () => {
      const keydown = started, value = input.value
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (input.value === value) window.rosterLatency.push(performance.now() - keydown)
      }))
    })
  })
  for (let i = 0; i < 24; i++) {
    await run(() => {
      const input = document.querySelector('input[aria-label="Search contacts"]')
      window.nextRosterInput = new Promise(resolve => {
        input.addEventListener('input', () => requestAnimationFrame(() => requestAnimationFrame(resolve)), { once:true })
      })
    })
    if (i % 2) send('Backspace')
    else {
      web.sendInputEvent({ type: 'keyDown', keyCode: 'A' })
      web.sendInputEvent({ type: 'char', keyCode: 'a' })
      web.sendInputEvent({ type: 'keyUp', keyCode: 'A' })
    }
    const deadline = AbortSignal.timeout(3000)
    await Promise.race([web.executeJavaScript('window.nextRosterInput'), new Promise((_, reject) => deadline.addEventListener('abort', () => reject(new Error('The roster search did not acknowledge a keystroke.')), { once:true }))])
  }
  const samples = await run(() => window.rosterLatency)
  const sorted = [...samples].sort((a,b) => a - b)
  if (sorted.length !== 24) throw new Error('Incomplete roster acknowledgement measurements')
  await writeFile(join(output, 'timing.json'), JSON.stringify({
    routeReloads: routeTimes, keydownToSecondFrameMs: samples,
    p95Ms: sorted[Math.ceil(sorted.length * .95) - 1], provisionalTargetMs: 100,
  }, null, 2))

  const frames = ['01-roster-focus', '02-capture-open', '03-capture-dismissed']
  await writeFile(join(output, 'capture-review.html'), `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Keyboard capture walkthrough</title>
<style>body{max-width:1280px;margin:auto;font:16px system-ui}figure{margin:0}img{display:block;width:100%;height:auto}figcaption,nav{padding:.5rem}button{padding:.5rem .75rem}</style>
<figure><img id="screen" alt="Recorded Worldview screen"><figcaption aria-live="polite"></figcaption></figure>
<nav aria-label="Walkthrough"><button id="previous">Previous</button> <button id="play">Play</button> <button id="next">Next</button></nav>
<script>
const frames = ${JSON.stringify(frames)}
const captions = ['Focus on the roster', 'Open capture with the keyboard', 'Dismiss capture']
const image = document.querySelector('#screen')
const caption = document.querySelector('figcaption')
let index = 0, timer
function show(step) {
  index = step
  image.src = frames[index] + '.png'
  caption.textContent = captions[index]
}
function step(amount) {
  clearInterval(timer)
  show((index + amount + frames.length) % frames.length)
}
document.querySelector('#previous').onclick = () => step(-1)
document.querySelector('#next').onclick = () => step(1)
document.querySelector('#play').onclick = () => {
  clearInterval(timer)
  show(0)
  timer = setInterval(() => {
    show(index + 1)
    if (index === frames.length - 1) clearInterval(timer)
  }, 1200)
}
show(0)
</script></html>`)
}
app.whenReady().then(review).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
