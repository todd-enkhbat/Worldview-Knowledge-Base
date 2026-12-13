import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Paperclip,
  Check,
  DeviceMobile,
  NotePencil,
  OpenAiLogo,
  Plugs,
  Desktop,
  LinkSimple,
  Eye,
  PencilSimple,
  SlidersHorizontal,
  X,
  Tray,
  CaretDown,
  Plus,
  CheckCircle,
  FileText,
  ArrowUpRight,
} from '@phosphor-icons/react'
import { getStore, subscribeRepo, useRepoStatus } from '../data/repo.ts'
import { INBOX_KEY, maxCaptureBytes, selectSuggestion, type Capture, type Fields, type InboxView } from './inbox.ts'
import './inbox.css'

type Command = (body: Record<string, unknown>) => Promise<InboxView | undefined>

async function request(body?: Record<string, unknown>, signal?: AbortSignal): Promise<InboxView> {
  const response = await fetch('/api/capture/inbox', {
    method: body ? 'POST' : 'GET',
    headers: { 'x-wv-client': 'capture-inbox', 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
    signal,
  })
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Open the local Mac workspace to use Inbox.')
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  return data
}

function Original({ file }: { file: Capture['files'][number] }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let active = true,
      object = ''
    void getStore()
      .getBlob(file.blobId)
      .then((blob) => {
        if (active) {
          object = blob ? URL.createObjectURL(blob) : ''
          setUrl(object || 'missing')
        }
      })
      .catch(() => {
        if (active) setUrl('missing')
      })
    return () => {
      active = false
      if (object) URL.revokeObjectURL(object)
    }
  }, [file.blobId])
  if (!url || url === 'missing') return <p>{url ? 'Original unavailable. Check your backup.' : 'Loading original…'}</p>
  return (
    <div>
      {file.mime.startsWith('audio/') && <audio controls src={url} aria-label={file.name} />}
      {file.mime.startsWith('image/') && <img alt={file.name} src={url} />}
      <a download={file.name} href={url}>
        Download {file.name}
      </a>
    </div>
  )
}

function origin(item: Capture) {
  const agent = item.submission?.agent
  if (agent && /^(?:private-drive-|chatgpt\b|openai\b)/i.test(agent)) return 'ChatGPT'
  if (agent) return 'Connected app'
  return item.mobile ? 'iPhone' : 'Mac'
}

function Source({ item }: { item: Capture }) {
  const label = origin(item)
  const Icon = label === 'ChatGPT' ? OpenAiLogo : item.mobile ? DeviceMobile : item.submission ? Plugs : Desktop
  const date = new Date(item.createdAt)
  const day =
    date.toDateString() === new Date().toDateString()
      ? 'Today'
      : date.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          ...(date.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }),
        })
  return (
    <div className="ci-source">
      <span className="ci-icon">
        <Icon aria-hidden size={19} />
      </span>
      <strong>{label}</strong>
      <time dateTime={date.toISOString()} title={date.toLocaleString()}>
        {day} · {date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
      </time>
    </div>
  )
}

function OriginalDetails({ item }: { item: Capture }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="ci-original" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Source details{item.files.length ? ' · ' + item.files.length + ' attached' : ''}</summary>
      {open && (
        <>
          {item.submission && (
            <p>
              {item.submission.kind.replaceAll('_', ' ')} · {item.submission.agent}
            </p>
          )}
          {item.context && <p>{item.context}</p>}
          {item.files.map((f, i) => (
            <Original file={f} key={i} />
          ))}
          {!!item.dates.length && <p>Dates as written · {item.dates.join(' · ')}</p>}
          {item.urls.map((url) => (
            <p key={url}>{url}</p>
          ))}
          <details>
            <summary>Original text and extraction</summary>
            <p className="ci-raw">{item.raw || item.text || 'No readable text yet.'}</p>
            {item.prior?.map((f, i) => (
              <p className="ci-raw" key={i}>
                {f.body}
              </p>
            ))}
          </details>
        </>
      )}
    </details>
  )
}

function Preview({ fields }: { fields: Fields }) {
  const [full, setFull] = useState(false)
  const title = fields.title.trim(),
    body = fields.body.trim()
  const firstBreak = body.indexOf('\n')
  const rest =
    body === title
      ? ''
      : firstBreak > 0 && body.slice(0, firstBreak).trim() === title
        ? body.slice(firstBreak + 1).trim()
        : body
  const text = [fields.summary.trim(), rest].filter(Boolean).join('\n\n')
  // Shorten only the preview. The unmodified body is always used for filing.
  const snippet = text
    .slice(0, 1024)
    .replace(/\[([^\]]+)\]\(https?:\/\/[^\s)]+\)/g, '$1')
    .replace(/https?:\/\/([^/\s]+)\S*/g, '$1')
    .replace(/^[#>* -]+\s*/gm, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const long = text.length > 1024 || snippet.length > 205
  return (
    <div className="ci-preview">
      <h3>{title || 'Untitled note'}</h3>
      {text && (
        <p className={full ? 'ci-raw' : undefined}>
          {full ? text : long ? snippet.slice(0, 205).trimEnd() + '…' : snippet}
        </p>
      )}
      {(long || text !== snippet) && (
        <button type="button" className="ci-link" aria-expanded={full} onClick={() => setFull(!full)}>
          {full ? 'Show less' : 'Read full note'}
          <CaretDown aria-hidden />
        </button>
      )}
    </div>
  )
}

const kinds = {
  person: 'People',
  company: 'Companies',
  project: 'Projects',
  note: 'Related notes',
  task: 'Add to To-do',
  contact: 'Create contacts',
}

function LinkChoices({
  item,
  fields,
  patch,
}: {
  item: Capture
  fields: Fields
  patch: (part: Partial<Fields>) => void
}) {
  const selected = new Set(fields.selected)
  const groups = new Map<string, Capture['suggestions']>()
  for (const s of item.suggestions) {
    const key = s.group || kinds[s.kind]
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(s)
  }
  return (
    <div className="ci-choices">
      {[...groups].map(([group, items]) => (
        <fieldset key={group}>
          <legend>{group}</legend>
          {items.map((s) => {
            const checked = selected.has(s.id)
            return (
              <div key={s.id}>
                <label className="ci-option">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => patch(selectSuggestion(fields, item.suggestions, s, e.target.checked))}
                  />
                  <span>
                    {s.name}
                    <small>{s.reason}</small>
                  </span>
                </label>
                {checked && s.kind === 'person' && (
                  <>
                    {/^[\p{L} '-]+$/u.test(s.mention) &&
                      s.name.toLowerCase() !== s.mention &&
                      !fields.body.toLowerCase().includes(s.name.toLowerCase()) && (
                        <button
                          className="ci-link"
                          onClick={() => {
                            const match = new RegExp('(?<![\\p{L}])' + s.mention + '(?![\\p{L}])', 'iu')
                            patch({ body: fields.body.replace(match, () => s.name) })
                          }}
                        >
                          Use “{s.name}” in note
                        </button>
                      )}
                    <label className="ci-option ci-remember">
                      <input
                        type="checkbox"
                        checked={fields.remember.includes(s.id)}
                        onChange={(e) =>
                          patch({
                            remember: e.target.checked
                              ? [...fields.remember, s.id]
                              : fields.remember.filter((id) => id !== s.id),
                          })
                        }
                      />
                      Remember in this project or general inbox
                    </label>
                  </>
                )}
              </div>
            )
          })}
        </fieldset>
      ))}
    </div>
  )
}

interface Draft {
  base: Capture
  fields: Fields
  labels: string
}

function ReviewCard({
  item,
  command,
  view,
  busy,
}: {
  item: Capture
  command: Command
  view: InboxView
  busy: boolean
}) {
  const [draft, setDraft] = useState<Draft>()
  const [edit, setEdit] = useState(false)
  const [links, setLinks] = useState(false)
  const [saved, setSaved] = useState(false)
  const [mention, setMention] = useState(''),
    [query, setQuery] = useState('')
  const base = draft?.base ?? item,
    fields = draft?.fields ?? base.fields
  const labels = draft?.labels ?? fields.topics.join(', ')
  const stale = base.revision !== item.revision
  const failed = base.status === 'failed'
  const processing = base.status === 'processing'
  const selected = base.suggestions.filter((s) => fields.selected.includes(s.id))
  const additions = selected.filter((s) => s.kind === 'contact' || s.kind === 'task')
  const linked = selected.filter((s) => s.kind !== 'contact' && s.kind !== 'task')
  const actionable = !!fields.title.trim() && !!fields.body.trim()
  function patch(part: Partial<Fields>, tags = labels) {
    setDraft({ base, fields: { ...fields, ...part }, labels: tags })
    setSaved(false)
  }
  async function submit(action: string) {
    if (stale) return
    const result = await command({
      action,
      id: base.id,
      revision: base.revision,
      mention,
      query,
      fields:
        labels === base.fields.topics.join(', ')
          ? fields
          : {
              ...fields,
              topics: labels
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean),
            },
    })
    if (!result) return
    setDraft(undefined)
    setSaved(action === 'save')
    if (action === 'save') setEdit(false)
    if (action === 'match') {
      setLinks(true)
      setMention('')
      setQuery('')
    }
  }
  return (
    <article className="ci-review" aria-label={fields.title || 'Draft'} aria-busy={busy}>
      <div className="ci-between">
        <Source item={base} />
        {!processing && !failed && (
          <button className="ci-edit" aria-expanded={edit} onClick={() => setEdit(!edit)}>
            {edit ? <Eye aria-hidden /> : <PencilSimple aria-hidden />}
            {edit ? 'Preview' : 'Edit'}
          </button>
        )}
      </div>
      {stale && (
        <p role="alert">
          This draft changed elsewhere. Copy your edits before reloading.{' '}
          <button
            className="ci-link"
            onClick={() => {
              setDraft(undefined)
              setSaved(false)
            }}
          >
            Load latest
          </button>
        </p>
      )}
      {base.submission?.missingOriginal && <p className="ci-warning">Original not supplied</p>}
      {base.clarifications?.map((text, i) => (
        <p key={i} className="ci-warning">
          Suggested clarification · {text}
        </p>
      ))}
      {base.files.length > 0 && (
        <div className="ci-files">
          {base.files.map((f, i) => (
            <span key={i}>
              <Paperclip aria-hidden />
              {f.name}
            </span>
          ))}
        </div>
      )}
      {processing ? (
        <div className="ci-between">
          <span role="status">Preparing {base.files[0]?.name || 'your draft'}…</span>
          <button className="ci-link" onClick={() => void submit('pause')}>
            Pause processing
          </button>
        </div>
      ) : (
        <>
          {base.error && (
            <p role="alert">
              {base.error}{' '}
              <button disabled={stale} className="ci-link" onClick={() => void submit('retry')}>
                Retry extraction
              </button>
            </p>
          )}
          {edit || failed ? (
            <div className="ci-editor">
              <label>
                Title
                <input maxLength={200} value={fields.title} onChange={(e) => patch({ title: e.target.value })} />
              </label>
              <label>
                Note
                <textarea
                  rows={6}
                  maxLength={500000}
                  value={fields.body}
                  onChange={(e) => patch({ body: e.target.value })}
                />
              </label>
              <label>
                Summary (optional)
                <input maxLength={4000} value={fields.summary} onChange={(e) => patch({ summary: e.target.value })} />
              </label>
              <label>
                Topics, separated by commas
                <input value={labels} onChange={(e) => patch({}, e.target.value)} />
              </label>
            </div>
          ) : (
            <Preview fields={fields} />
          )}
          {labels && !edit && !failed && (
            <div className="ci-tags" aria-label="Topics">
              {labels
                .split(',')
                .filter((t) => t.trim())
                .map((tag, i) => (
                  <span key={i}>{tag.trim()}</span>
                ))}
            </div>
          )}
          {!!linked.length && (
            <div className="ci-linked">
              <span>
                <LinkSimple aria-hidden />
                Linked
              </span>
              {linked.map((s) => (
                <button
                  key={s.id}
                  aria-label={'Unlink ' + s.name}
                  onClick={() => patch(selectSuggestion(fields, base.suggestions, s, false))}
                >
                  {s.name}
                  <X aria-hidden size={12} />
                </button>
              ))}
              {linked.length > 1 && (
                <button
                  className="ci-link"
                  onClick={() => patch({ selected: additions.map((s) => s.id), remember: [] })}
                >
                  Clear links
                </button>
              )}
            </div>
          )}
          {additions.map((s) => (
            <div className="ci-warning" key={s.id}>
              {s.kind === 'task' ? 'New task' : 'New contact'} · {s.name}{' '}
              <button className="ci-link" onClick={() => patch(selectSuggestion(fields, base.suggestions, s, false))}>
                Remove
              </button>
            </div>
          ))}
          {fields.remember.length > 0 && (
            <p className="ci-meta">
              Remember matches for{' '}
              {selected
                .filter((s) => fields.remember.includes(s.id))
                .map((s) => s.name)
                .join(', ')}
            </p>
          )}
          {(links || edit || failed) && (
            <div className="ci-more">
              {links && <LinkChoices item={base} fields={fields} patch={patch} />}
              {(edit || failed) && (
                <>
                  <OriginalDetails item={base} />
                  {!failed && (
                    <details>
                      <summary>Match a nickname or misspelling</summary>
                      <label>
                        Name as written
                        <input value={mention} onChange={(e) => setMention(e.target.value)} />
                      </label>
                      <label>
                        Search saved people
                        <input value={query} onChange={(e) => setQuery(e.target.value)} />
                      </label>
                      <p>{draft ? 'Save your draft before matching names.' : 'Replaces suggestions for this name.'}</p>
                      <button
                        className="knowledge-button"
                        disabled={stale || !!draft || !mention.trim() || !query.trim()}
                        onClick={() => void submit('match')}
                      >
                        Find matches
                      </button>
                    </details>
                  )}
                  {view.cloud && (
                    <details>
                      <summary>Optional cloud assistance</summary>
                      <p>
                        Send the saved draft, context, photos and permitted related titles to OpenAI. Save edits first.
                        Estimated spend this month ${view.spent.toFixed(2)} of ${view.budget}.
                      </p>
                      <button
                        className="knowledge-button"
                        disabled={stale || !!draft}
                        onClick={() => void submit('enhance')}
                      >
                        Send and propose revision
                      </button>
                    </details>
                  )}
                  {view.channel &&
                    !base.mobile &&
                    (view.shared.includes(base.id) ? (
                      <small>Shared with paired iPhone</small>
                    ) : (
                      <button
                        className="ci-link"
                        disabled={stale || !!draft}
                        onClick={() =>
                          void command({ action: 'share', channel: view.channel, id: base.id, revision: base.revision })
                        }
                      >
                        Share original and saved draft with iPhone
                      </button>
                    ))}
                </>
              )}
            </div>
          )}
          <div className="ci-footer">
            {!!base.suggestions.length && (
              <button className="ci-edit" aria-expanded={links} onClick={() => setLinks(!links)}>
                <SlidersHorizontal aria-hidden />
                {links ? 'Hide options' : 'Connections'} <CaretDown aria-hidden />
              </button>
            )}
            {saved && (
              <span role="status" className="ci-meta">
                Draft saved
              </span>
            )}
            <div className="ci-actions">
              {(draft || edit || failed) && (
                <button className="knowledge-button" disabled={stale} onClick={() => void submit('save')}>
                  Save draft
                </button>
              )}
              <button
                className="knowledge-button is-primary"
                disabled={stale || !actionable}
                onClick={() => void submit('approve')}
              >
                <Check weight="bold" aria-hidden />
                {busy ? 'Saving…' : 'Approve & save'}
              </button>
            </div>
          </div>
          {!actionable && <p className="ci-meta">Add a title and note to approve.</p>}
        </>
      )}
    </article>
  )
}

async function encode(file: File) {
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('Could not read ' + file.name))
    reader.readAsDataURL(file)
  })
  return { name: file.name, mime: file.type || (/\.m4a$/i.test(file.name) ? 'audio/mp4' : ''), data }
}

export default function CaptureInbox() {
  const writer = useRepoStatus((s) => s.writer)
  const [view, setView] = useState<InboxView>()
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [pending, setPending] = useState('')
  const [receipt, setReceipt] = useState<Capture>()
  const [compose, setCompose] = useState(false)
  const [text, setText] = useState(''),
    [context, setContext] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const notice = useRef<HTMLDivElement>(null)
  const loading = useRef<AbortController | null>(null),
    uploadId = useRef(''),
    locked = useRef(false)
  const refresh = useCallback(async () => {
    if (locked.current) return
    loading.current?.abort()
    const controller = new AbortController()
    loading.current = controller
    try {
      const data = await request(undefined, controller.signal)
      if (!controller.signal.aborted) {
        setView(data)
        setLoadError('')
      }
    } catch (e) {
      if (!controller.signal.aborted) setLoadError((e as Error).message)
    }
  }, [])
  useEffect(() => {
    void refresh()
    const check = () => {
      if (!document.hidden) void refresh()
    }
    const stop = subscribeRepo((change) => {
      if (change.type === 'kv' && change.keys.includes(INBOX_KEY)) check()
    })
    const timer = setInterval(check, 15000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      loading.current?.abort()
      stop()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [refresh])
  useEffect(() => {
    if (compose) composer.current?.focus()
  }, [compose])
  useEffect(() => {
    if (receipt) notice.current?.focus()
  }, [receipt])
  const command: Command = async (body) => {
    if (locked.current || !writer) return
    locked.current = true
    loading.current?.abort()
    setPending(String(body.id ?? body.action))
    setError('')
    try {
      if (body.action === 'create') {
        const id = (uploadId.current ||= crypto.randomUUID())
        body = {
          ...body,
          upload: { id, text, context, createdAt: Date.now(), files: await Promise.all(files.map(encode)) },
        }
      }
      const data = await request(body)
      setView(data)
      setLoadError('')
      if (body.action === 'approve') setReceipt(data.entries.find((x) => x.id === body.id && x.status === 'filed'))
      return data
    } catch (e) {
      setError((e as Error).message)
    } finally {
      locked.current = false
      setPending('')
    }
  }
  async function create() {
    if ((!text.trim() && !files.length) || locked.current) return
    if (files.reduce((n, f) => n + f.size, 0) > maxCaptureBytes || files.length > 30) {
      setError('Use up to 30 files and 64 MiB per note.')
      return
    }
    if (await command({ action: 'create' })) {
      uploadId.current = ''
      setCompose(false)
      setReceipt(undefined)
      setText('')
      setContext('')
      setFiles([])
      void refresh()
    }
  }

  const queue = view?.entries.filter((x) => x.status !== 'filed') ?? []
  const filed = view?.entries.filter((x) => x.status === 'filed') ?? []
  return (
    <div className="ci">
      {!writer && <p>Use the writable Worldview window to edit captures.</p>}
      {(error || loadError) && (
        <div className="ci-warning" role="alert">
          {error || loadError}{' '}
          <button
            className="ci-link"
            onClick={() => {
              setError('')
              void refresh()
            }}
          >
            Refresh
          </button>
        </div>
      )}
      {!view ? (
        !error && !loadError && (
          <div role="status" className="ci-loading">
            Loading Inbox…
          </div>
        )
      ) : (
        <>
          <div className="ci-between ci-heading">
            <h2>
              To review <span>{queue.length}</span>
            </h2>
            {writer && (
              <button className="knowledge-button" aria-expanded={compose} onClick={() => setCompose(!compose)}>
                {compose ? <X aria-hidden /> : <Plus aria-hidden />}
                {compose ? 'Close' : text || files.length ? 'Resume capture' : 'New capture'}
              </button>
            )}
          </div>
          {compose && (
            <fieldset disabled={!!pending || !writer}>
              <form
                className="ci-composer"
                onChange={() => {
                  uploadId.current = ''
                }}
                onSubmit={(e) => {
                  e.preventDefault()
                  void create()
                }}
              >
                <textarea
                  ref={composer}
                  aria-label="New capture"
                  placeholder="Write a thought or paste a link…"
                  value={text}
                  rows={3}
                  maxLength={500000}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      void create()
                    }
                  }}
                />
                <input
                  aria-label="Context"
                  placeholder="Add a person or project (optional)"
                  value={context}
                  maxLength={4000}
                  onChange={(e) => setContext(e.target.value)}
                />
                <input
                  hidden
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/heic,image/heif,image/webp,audio/*,.m4a,.pdf"
                  ref={fileInput}
                  onChange={(e) => {
                    setFiles([...files, ...(e.target.files ?? [])])
                    e.target.value = ''
                  }}
                />
                {files.map((file, i) => (
                  <div className="ci-between" key={i}>
                    {file.name}
                    <button
                      type="button"
                      className="ci-link"
                      onClick={() => {
                        setFiles(files.filter((_, j) => i !== j))
                        uploadId.current = ''
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="ci-between">
                  <button className="ci-edit" type="button" onClick={() => fileInput.current?.click()}>
                    <Paperclip aria-hidden />
                    Attach files
                  </button>
                  <button
                    type="submit"
                    className="knowledge-button is-primary"
                    disabled={!text.trim() && !files.length}
                  >
                    <NotePencil aria-hidden />
                    {pending === 'create' ? 'Preparing…' : 'Prepare draft'}
                  </button>
                </div>
              </form>
            </fieldset>
          )}
          {receipt && (
            <div ref={notice} className="ci-receipt" role="status" tabIndex={-1}>
              <CheckCircle weight="fill" size={22} aria-hidden />
              <span>Saved to Library</span>
              <a href={'#/library?source=' + receipt.sourceId}>
                Open note <ArrowUpRight aria-hidden />
              </a>
              <button aria-label="Dismiss confirmation" onClick={() => setReceipt(undefined)}>
                <X aria-hidden />
              </button>
            </div>
          )}
          {!queue.length && !receipt && (
            <div className="ci-empty">
              <Tray size={32} aria-hidden />
              <strong>Nothing waiting for review</strong>
              <span>New captures will appear here.</span>
            </div>
          )}
          <fieldset className="ci-shell" disabled={!!pending || !writer}>
            {queue.map((item) => (
              <ReviewCard key={item.id} item={item} view={view} command={command} busy={pending === item.id} />
            ))}
          </fieldset>
          {filed.length > 0 && (
            <section className="ci-filed">
              <h2>
                Filed notes <span>{filed.length}</span>
              </h2>
              {filed.map((item) => (
                <article className="ci-row" key={item.id}>
                  <a className="ci-file-link" href={'#/library?source=' + item.sourceId}>
                    <span className="ci-icon">
                      <FileText aria-hidden size={18} />
                    </span>
                    <span>
                      <strong>{item.fields.title}</strong>
                      <small>
                        {origin(item)} ·{' '}
                        {new Date(item.createdAt).toLocaleDateString(undefined, {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </small>
                    </span>
                    <ArrowUpRight aria-hidden size={17} />
                  </a>
                  <OriginalDetails item={item} />
                </article>
              ))}
            </section>
          )}
          <fieldset disabled={!!pending || !writer} className="ci-settings">
            <details>
              <summary>
                <DeviceMobile /> iPhone sync
              </summary>
              {view.channel ? (
                <>
                  <p>
                    Enter <strong>{view.channel}</strong> in Worldview Capture on your phone. Use the same iCloud
                    account.
                  </p>
                  <p>{view.syncError}</p>
                </>
              ) : (
                <p>Exchange iPhone captures and review decisions through your private iCloud container.</p>
              )}
              <button
                className="knowledge-button"
                onClick={() => void command({ action: 'pair', enabled: !view.channel })}
              >
                {view.channel ? 'Disconnect iPhone' : 'Pair iPhone'}
              </button>
            </details>
            {!!view.preferences.length && (
              <details>
                <summary>Remembered names</summary>
                {view.preferences.map((p, i) => (
                  <p key={i}>
                    {p.mention} → {p.name} · {p.project || 'General'}{' '}
                    <button
                      className="knowledge-text-button"
                      onClick={() => void command({ action: 'forget', revision: view.revision, index: i })}
                    >
                      Forget
                    </button>
                  </p>
                ))}
              </details>
            )}
          </fieldset>
        </>
      )}
    </div>
  )
}
