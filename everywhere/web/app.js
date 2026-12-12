const $ = (s) => document.querySelector(s)
const el = (type, text, cls) => {
  const n = document.createElement(type)
  if (text != null) n.textContent = text
  if (cls) n.className = cls
  return n
}
const friendly = (ms) =>
  new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const phase = {
  review: 'Ready to review',
  approved: 'Approved · waiting for Mac',
  waiting: 'Waiting for Mac to extract text',
  conflict: 'Compare edits',
  filed: 'Filed',
}
let key = sessionStorage.getItem('worldview') || '',
  epoch = 0,
  files = [],
  recorder,
  stream
const urls = []
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
function notice(message, error = false) {
  const node = $('#notice')
  node.hidden = !message
  node.textContent = message
  node.className = error ? 'error' : ''
}
function button(label, act, cls = 'light') {
  const b = el('button', label, cls)
  b.type = 'button'
  b.onclick = () => run(b, act)
  return b
}
async function run(b, action) {
  const start = epoch
  b.disabled = true
  try {
    await action()
  } catch (e) {
    if (start === epoch) notice(e.message || 'Try again.', true)
  } finally {
    b.disabled = false
  }
}
function form(node, action) {
  node.onsubmit = (e) => {
    e.preventDefault()
    if (e.submitter?.disabled) return
    run(e.submitter || node, () => action(new FormData(node)))
  }
}
async function api(path, data = {}) {
  let res
  try {
    res = await fetch('/' + (path.includes('/') ? path : 'api/memory/' + path), {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
  } catch {
    throw Error('Offline. Reconnect and try again.')
  }
  if (res.status === 401) {
    sessionStorage.removeItem('worldview')
    key = ''
    show('unlock')
  }
  const value = await res.json()
  if (!res.ok) throw Error(value.error || 'Request failed.')
  return value
}
function show(...names) {
  for (const n of document.querySelectorAll('main section')) n.hidden = !names.includes(n.id)
  $('nav').hidden = $('#access').hidden = !key
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === '#' + names[0]) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  }
}
function row(title, sub, action) {
  const b = button('', action, 'row'),
    s = el('span')
  s.append(el('strong', title), el('small', sub))
  b.append(s, el('span', '›', 'arrow'))
  return b
}
function sectionLabel(text) {
  return el('p', text, 'eyebrow')
}
function link(label, href) {
  const a = el('a', label)
  a.href = href
  return a
}
function clearUrls() {
  while (urls.length) URL.revokeObjectURL(urls.pop())
}
function navigate(to) {
  if (location.hash === '#' + to) void render()
  else location.hash = to
}
const refreshing = () => void render()
for (const button of document.querySelectorAll('.refresh')) button.onclick = refreshing
async function render() {
  const token = ++epoch
  clearUrls()
  const [view, id] = location.hash.slice(1).split('/')
  notice('')
  if (!key) {
    show('unlock')
    return
  }
  window.scrollTo(0, 0)
  const home = !['inbox', 'ask', 'recent', 'review', 'detail', 'access'].includes(view)
  show(...(home ? ['capture', 'inbox', 'recent'] : [view === 'access' ? 'settings' : view]))
  $('#issued').replaceChildren()
  try {
    if (view === 'review') {
      const root = $('#review')
      root.replaceChildren(el('p', 'Opening draft…'))
      const d = await api('owner/review', { id })
      if (epoch === token) review(root, d)
    } else if (view === 'detail') {
      const root = $('#detail')
      root.replaceChildren(el('p', 'Opening record…'))
      const r = await api('read_record', { id: decodeURIComponent(id) })
      if (epoch === token) detail(root, r)
    } else if (view === 'access') {
      await access(token)
    } else if (view === 'ask') $('#search input').focus()
    else {
      if (home) await flush()
      if (epoch !== token) return
      if (home || view === 'inbox') {
        const list = $('#drafts')
        list.replaceChildren(el('p', 'Checking drafts…'))
        const drafts = await api('get_inbox')
        if (epoch !== token) return
        list.replaceChildren()
        if (!drafts.length) list.append(el('p', 'All caught up. New drafts will appear here for review.'))
        for (const d of drafts.slice(0, home ? 4 : undefined))
          list.append(
            row(d.title || 'Untitled', phase[d.phase] + ' · ' + friendly(d.createdAt), () => navigate('review/' + d.id)),
          )
        if (home && drafts.length > 4) list.append(link('See all ' + drafts.length + ' drafts', '#inbox'))
      }
      if (home || view === 'recent') {
        const result = await api('get_recent_activity', { limit: home ? 4 : 30 })
        if (epoch !== token) return
        results($('#history'), result, 'No published records synced yet.')
        $('#sync').textContent = result.syncedAt
          ? 'Library synced ' + friendly(result.syncedAt) + ' · Drafts stay private until approval.'
          : 'Drafts stay private until you approve. Waiting for the first Mac sync.'
      }
    }
  } catch (e) {
    if (token === epoch) {
      notice(e.message, true)
      for (const n of document.querySelectorAll('main section:not([hidden]) p'))
        if (/^(Checking drafts|Opening record|Opening draft)…$/.test(n.textContent)) n.textContent = 'Refresh to try again.'
    }
  }
}
form($('#login'), async (data) => {
  key = String(data.get('key')).trim()
  try {
    await api('owner/status')
  } catch (e) {
    key = ''
    throw e
  }
  sessionStorage.setItem('worldview', key)
  $('#login').reset()
  await render()
})
$('#lock').onclick = () => {
  sessionStorage.removeItem('worldview')
  stream?.getTracks().forEach((t) => t.stop())
  location.replace('/')
  location.reload()
}
window.addEventListener('hashchange', refreshing)
$('#today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

// Encrypt unsent drafts locally with the owner key. A stable request ID survives retries and reloads.
const db = new Promise((resolve, reject) => {
  const req = indexedDB.open('worldview-private', 1)
  req.onupgradeneeded = () => req.result.createObjectStore('queued', { keyPath: 'id' })
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(Error('Local storage unavailable.'))
})
async function queue(op, value) {
  const tx = (await db).transaction('queued', 'readwrite')
  const req = tx.objectStore('queued')[op](value)
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = () => reject(Error('Check free storage. Draft could not be saved.'))
  })
}
async function encryption() {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('Worldview inbox ' + key))
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
async function enqueue(data) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const content = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await encryption(),
    new TextEncoder().encode(JSON.stringify(data)),
  )
  await queue('put', { id: data.requestId, iv, content })
}
async function flush() {
  const out = $('#outbox')
  out.replaceChildren()
  const pending = await queue('getAll')
  for (const q of pending) {
    try {
      const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: q.iv }, await encryption(), q.content)
      const data = JSON.parse(new TextDecoder().decode(raw))
      const result = await api('capture', data)
      await queue('delete', q.id)
      out.append(el('p', 'Draft saved · ' + phase[result.phase], 'callout'), link('Open draft', '#review/' + result.id))
    } catch (e) {
      const p = el(
        'p',
        'Saved on this device. ' + (e.name === 'OperationError' ? 'Sign in with the original key to retry.' : e.message),
        'callout',
      )
      p.append(button('Retry', refreshing))
      out.append(p)
    }
  }
}
window.addEventListener('online', () => {
  if (key) void flush().catch((e) => notice(e.message, true))
})
function attachments() {
  const box = $('#attachments')
  box.replaceChildren()
  files.forEach((f, i) => {
    const p = el('div', null, 'line')
    p.append(
      el('span', i + 1 + '. ' + f.name),
      button('Remove', () => {
        files.splice(i, 1)
        attachments()
      }),
    )
    box.append(p)
  })
}
const types = [
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/heif',
  'image/webp',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/webm',
  'audio/aiff',
  'audio/flac',
  'application/pdf',
]
function mime(f) {
  return /\.m4a$/i.test(f.name) ? 'audio/mp4' : f.type.split(';')[0]
}
for (const [b, input] of [
  ['#scan', '#camera'],
  ['#attach', '#files'],
]) {
  $(b).onclick = () => $(input).click()
  $(input).onchange = () => {
    files.push(...$(input).files)
    $(input).value = ''
    attachments()
  }
}
$('#record').onclick = () =>
  run($('#record'), async () => {
    if (recorder?.state === 'recording') {
      recorder.stop()
      return
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      recorder = new MediaRecorder(stream)
      const chunks = []
      recorder.ondataavailable = (e) => chunks.push(e.data)
      recorder.onstop = () => {
        const type = recorder.mimeType.split(';')[0],
          ext = type === 'audio/mp4' ? 'm4a' : type.split('/')[1]
        stream.getTracks().forEach((t) => t.stop())
        files.push(new File(chunks, 'Voice note.' + ext, { type }))
        attachments()
        $('#record span').textContent = 'Record'
        $('#record').classList.remove('active')
        $('#submit').disabled = false
      }
      recorder.start()
      $('#record span').textContent = 'Stop'
      $('#record').classList.add('active')
      $('#submit').disabled = true
    } catch {
      stream?.getTracks().forEach((t) => t.stop())
      throw Error('Allow microphone access or attach a saved voice memo.')
    }
  })
const encode = (f) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ name: f.name, mime: mime(f), data: reader.result.split(',')[1] })
    reader.onerror = () => reject(Error('Could not read ' + f.name))
    reader.readAsDataURL(f)
  })
form($('#compose'), async (data) => {
  if (!files.length && !data.get('text').trim()) throw Error('Write a thought or add an attachment.')
  if (
    files.length > 30 ||
    files.some((f) => !f.size || !types.includes(mime(f))) ||
    files.reduce((n, f) => n + f.size, 0) > 67108864
  )
    throw Error('Add up to 30 supported photos, recordings or PDFs totaling 64 MiB or less.')
  const compose = $('#compose')
  compose.inert = true
  try {
    const draft = {
      requestId: crypto.randomUUID(),
      createdAt: Date.now(),
      text: data.get('text'),
      context: data.get('context'),
      files: await Promise.all(files.map(encode)),
    }
    await enqueue(draft)
    compose.reset()
    files = []
    attachments()
    notice('Saved on this device. Sending…')
    await render()
  } finally {
    compose.inert = false
  }
})
function results(box, data, empty) {
  box.replaceChildren()
  if (!data.results.length) box.append(el('p', empty))
  for (const r of data.results)
    box.append(
      row(r.title, r.kind + ' · ' + friendly(r.at) + ' · ' + r.text.slice(0, 125), () =>
        navigate('detail/' + encodeURIComponent(r.id)),
      ),
    )
}
form($('#search'), async (data) => {
  const matches = $('#matches')
  notice('')
  matches.replaceChildren(el('p', 'Searching…'))
  try {
    const result = await api('get_context', { query: data.get('query') })
    results(matches, result, 'No matches. Try another name or a shorter phrase.')
    matches.prepend(
      el('p', result.syncedAt ? 'Library synced ' + friendly(result.syncedAt) : 'Waiting for the first Mac sync.', 'small'),
    )
  } catch (e) {
    matches.replaceChildren()
    throw e
  }
})
function mediaButton(id, file, original = false) {
  const b = button('Open ' + file.name, async () => {
    const chunks = []
    let offset = 0
    do {
      const { data, nextOffset } = await api(original ? 'owner/original' : 'read_attachment', {
        id,
        hash: file.hash,
        offset,
      })
      chunks.push(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)))
      offset = nextOffset
      if (offset) b.textContent = 'Loading ' + Math.floor((offset * 100) / file.bytes) + '%'
    } while (offset && b.isConnected)
    if (!b.isConnected) return
    const image = /^image\/(png|jpeg|webp|heic|heif)$/.test(file.mime),
      audio = file.mime.startsWith('audio/')
    const blob = new Blob(chunks, { type: image || audio ? file.mime : 'application/octet-stream' })
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
    if (Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') !== file.hash)
      throw Error('Incomplete file. Retry the transfer.')
    const url = URL.createObjectURL(blob)
    urls.push(url)
    const save = link('Download ' + file.name, url)
    save.download = file.name
    const block = el('div')
    if (image || audio) {
      const preview = el(image ? 'img' : 'audio', null, 'original')
      preview.src = url
      preview.alt = file.name
      preview.controls = true
      block.append(preview)
    }
    block.append(save)
    b.replaceWith(block)
  })
  return b
}
function detail(root, r) {
  const text = el('p', r.text, 'pre')
  root.replaceChildren(
    link('Back to search', '#ask'),
    sectionLabel(r.kind + ' · ' + friendly(r.at)),
    el('h1', r.title),
    text,
  )
  let next = r.nextOffset
  if (next)
    root.append(
      button('Read more', async () => {
        const page = await api('read_record', { id: r.id, offset: next })
        if (page.version !== r.version) throw Error('This record changed. Refresh to continue.')
        text.textContent += page.text
        next = page.nextOffset
        if (!next) more.remove()
      }),
    )
  const more = root.lastChild
  if (r.tags.length) root.append(el('p', r.tags.join(' · ')))
  root.append(el('small', 'Source ' + (r.citation.id || r.id) + ' · revision ' + r.version))
  for (const file of r.files) root.append(mediaButton(r.id, file))
  const links = el('div')
  root.append(el('h2', 'Connections'), links)
  void api('find_connections', { id: r.id })
    .then((data) => results(links, data, 'No related records yet.'))
    .catch((e) => links.append(el('p', e.message)))
}
function field(label, value, multi = false) {
  const wrap = el('label', label),
    input = el(multi ? 'textarea' : 'input')
  input.value = value
  if (multi) input.rows = multi
  wrap.append(input)
  return wrap
}
function review(root, d) {
  const i = d.item,
    f = i.fields
  root.replaceChildren(
    link('Back to Inbox', '#inbox'),
    sectionLabel(phase[d.phase] + ' · ' + friendly(i.createdAt)),
    el('h1', 'Review draft'),
  )
  if (i.submission?.missingOriginal) root.append(el('p', 'Only text was provided. The original file is missing.', 'callout'))
  if (i.context) root.append(el('p', i.context))
  for (const answer of i.clarifications ?? []) root.append(el('p', 'Suggested clarification · ' + answer, 'callout'))
  if (i.error) root.append(el('p', 'Extraction incomplete. Check the original and enter any missing text.', 'error'))
  const original = el('details')
  original.append(el('summary', 'Original and extraction'), el('p', i.text || 'No text supplied.', 'pre'))
  if (i.raw !== i.text) original.append(el('p', i.raw, 'pre'))
  for (const file of i.files) original.append(mediaButton(i.id, file, true))
  root.append(original)
  if (d.reason) root.append(el('p', d.reason, 'callout'))
  for (const prev of [...(i.prior ?? [])].reverse()) {
    const history = el('details')
    history.append(
      el('summary', 'Compare another version'),
      el('strong', prev.title),
      el(
        'p',
        [prev.body, prev.summary, prev.topics.join(', '), prev.selected.join(', ')].filter(Boolean).join('\n\n'),
        'pre',
      ),
    )
    root.append(history)
  }
  if (!['review', 'conflict'].includes(d.phase)) {
    root.append(
      el('h2', f.title),
      el('p', f.body || 'Open Worldview on your Mac to extract text. The original is saved.', 'pre'),
      button('Refresh status', refreshing),
    )
    return
  }
  const inputs = [
    field('Title', f.title),
    field('Note', f.body, 7),
    field('Summary', f.summary, 2),
    field('Topics, separated by commas', f.topics.join(', ')),
  ]
  root.append(...inputs)
  if (i.dates.length || i.urls.length) root.append(el('p', [...i.dates, ...i.urls].join(' · ')))
  const checks = []
  if (i.suggestions.length)
    root.append(
      el('h2', 'Suggested connections'),
      el('p', 'Leave uncertain matches unchecked. Tasks and new contacts are optional.'),
    )
  for (const s of i.suggestions) {
    const label = el('label'),
      check = el('input'),
      remember = el('input')
    check.type = remember.type = 'checkbox'
    check.checked = f.selected.includes(s.id)
    remember.checked = f.remember.includes(s.id)
    label.append(check, ' ' + s.name, el('small', [s.group, s.kind, s.reason].filter(Boolean).join(' · ')))
    root.append(label)
    const memory = el('label')
    if (s.kind === 'person') {
      memory.append(remember, ' Remember in this context')
      root.append(memory)
    }
    memory.hidden = !check.checked
    check.onchange = () => {
      if (check.checked && s.group)
        for (const other of checks)
          if (other.s.id !== s.id && other.s.group === s.group) {
            other.check.checked = false
            other.memory.hidden = true
            other.remember.checked = false
          }
      memory.hidden = !check.checked
      if (!check.checked) remember.checked = false
    }
    checks.push({ s, check, remember, memory })
  }
  const actions = el('div', null, 'actions')
  async function save(action) {
    const [title, body, summary, topics] = inputs.map((n) => n.lastChild.value)
    const selected = checks.filter((c) => c.check.checked)
    const fields = {
      title,
      body,
      summary,
      topics: topics
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      selected: selected.map((c) => c.s.id),
      remember: selected.filter((c) => c.remember.checked).map((c) => c.s.id),
    }
    actions.inert = true
    try {
      await api('owner/decision', { id: i.id, revision: i.revision, action, fields })
      await render()
      notice(action === 'approve' ? 'Approved. Your Mac will file this on its next sync.' : 'Changes saved.')
    } finally {
      actions.inert = false
    }
  }
  actions.append(
    button('Save edits', () => save('save')),
    button('Approve note', () => save('approve'), 'primary'),
  )
  root.append(actions)
}
async function access(version) {
  const s = await api('owner/status')
  if (epoch !== version) return
  $('#usage').textContent =
    s.records +
    ' synced records · ' +
    (s.bytes / 1048576).toFixed(2) +
    ' MiB · ' +
    (s.syncedAt ? 'Synced ' + friendly(s.syncedAt) : 'Awaiting Mac') +
    (s.drive ? ' · Drive ' + (s.drive.ok ? 'connected' : 'paused') : '')
  const clients = $('#clients')
  clients.replaceChildren()
  if (!s.clients.length) clients.append(el('p', 'No agents connected.'))
  for (const c of s.clients) {
    const line = el('div', null, 'line')
    line.append(
      el('p', c.name + ' · ' + c.scopes.join(', ') + ' · Expires ' + friendly(c.expires)),
      button('Revoke', async () => {
        await api('owner/revoke', { id: c.id })
        await access(epoch)
        notice('Access revoked.')
      }),
    )
    clients.append(line)
  }
  $('#audit').replaceChildren(
    ...s.audit.map((a) =>
      el('p', friendly(a.at) + ' · ' + a.actor + ' · ' + a.op.replaceAll('_', ' ') + (a.ok ? '' : ' · failed'), 'small'),
    ),
  )
}
form($('#issue'), async (data) => {
  const oauth = data.get('oauth').trim() || undefined
  const result = await api('owner/issue', {
    name: data.get('name'),
    scopes: data.getAll('scope'),
    days: Number(data.get('days')),
    oauth,
  })
  $('#issued').replaceChildren(
    el('p', result.token ? 'Copy this secret now. It is shown only once.' : 'OAuth client registered.'),
    el('code', result.token || ''),
  )
  $('#issue').reset()
  await access(epoch)
})
void render()
