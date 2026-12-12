import { useCallback, useEffect, useRef, useState } from 'react'
import { Paperclip, Check, ArrowLeft, DeviceMobile, NotePencil } from '@phosphor-icons/react'
import { getStore, useRepoStatus } from '../data/repo.ts'
import { maxCaptureBytes, selectSuggestion, type Capture, type Fields, type InboxView } from './inbox.ts'
import './inbox.css'

const statuses = { processing: 'Processing', failed: 'Needs attention', review: 'Ready for review', filed: 'Filed' }
type Command = (body: Record<string, unknown>) => Promise<InboxView | undefined>

async function request(body?: Record<string, unknown>): Promise<InboxView> {
  const response = await fetch('/api/capture/inbox', {
    method: body ? 'POST' : 'GET',
    headers: { 'x-wv-client': 'capture-inbox', 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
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

function Editor({ item, command, view, back }: { item: Capture; command: Command; view: InboxView; back: () => void }) {
  const [base, setBase] = useState(item)
  const [fields, setFields] = useState(base.fields)
  const [labels, setLabels] = useState(fields.topics.join(', '))
  const [saved, setSaved] = useState(false)
  const [mention, setMention] = useState(''),
    [query, setQuery] = useState('')
  const edited = fields !== base.fields || labels !== base.fields.topics.join(', ')
  const stale = base.revision !== item.revision
  function reset(next: Capture) {
    setBase(next)
    setFields(next.fields)
    setLabels(next.fields.topics.join(', '))
    setSaved(false)
  }
  function patch(part: Partial<Fields>) {
    setFields({ ...fields, ...part })
    setSaved(false)
  }
  async function submit(action: string) {
    const updated = await command({
      action,
      mention,
      query,
      id: base.id,
      revision: base.revision,
      fields: {
        ...fields,
        topics: labels
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      },
    })
    const next = updated?.entries.find((x) => x.id === base.id)
    if (next) {
      reset(next)
      setSaved(action === 'save')
    }
  }
  const groups: Record<string, Capture['suggestions']> = {}
  for (const s of base.suggestions) {
    const label =
      s.group ||
      {
        contact: 'Create contacts',
        task: 'Add to To-do',
        note: 'Related notes',
        project: 'Projects',
        company: 'Companies',
        person: 'People',
      }[s.kind]
    const items = (groups[label] ??= [])
    items.push(s)
  }
  return (
    <div className="ci-editor">
      <button className="knowledge-text-button" onClick={back}>
        <ArrowLeft /> All captures
      </button>
      <p className="ci-meta">
        {new Date(base.createdAt).toLocaleString()} · {base.mobile ? 'iPhone' : 'Mac'} · {statuses[base.status]}
      </p>
      {stale && (
        <p role="alert">
          A newer version is available. Copy any edits you want to keep.{' '}
          <button className="knowledge-button" onClick={() => reset(item)}>
            Load latest
          </button>
        </p>
      )}
      {view.channel &&
        !base.mobile &&
        base.status !== 'filed' &&
        (view.shared.includes(base.id) ? (
          <small>Shared with paired iPhone</small>
        ) : (
          <button
            className="knowledge-text-button"
            onClick={() => void command({ action: 'share', channel: view.channel, id: base.id, revision: base.revision })}
          >
            Share original and saved draft with iPhone
          </button>
        ))}
      {base.submission && (
        <p>
          Via {base.submission.kind.replaceAll('_', ' ')} · {base.submission.agent}
          {base.submission.missingOriginal && ' · Original not supplied'}
        </p>
      )}
      {base.clarifications?.map((text, index) => (
        <p key={index}>Proposed clarification · {text}</p>
      ))}
      {base.context && <p>Context · {base.context}</p>}
      {base.files.map((f, i) => (
        <Original key={i} file={f} />
      ))}
      <details>
        <summary>Original text and extraction</summary>
        <p className="ci-raw">{base.raw || base.text || 'No readable text yet.'}</p>
        {base.prior?.map((f, i) => (
          <p className="ci-raw" key={i}>
            {f.body}
          </p>
        ))}
      </details>
      {base.status === 'filed' ? (
        <a className="knowledge-button" href={'#/library?source=' + base.sourceId}>
          Open in Library ↗
        </a>
      ) : base.status === 'processing' ? (
        <p role="status">
          Preparing your draft. You can leave this page.{' '}
          <button className="knowledge-button" onClick={() => void submit('pause')}>
            Pause processing
          </button>
        </p>
      ) : (
        <>
          {base.error && (
            <p role="alert">
              {base.error}{' '}
              <button disabled={stale} className="knowledge-button" onClick={() => void submit('retry')}>
                Retry extraction
              </button>
            </p>
          )}
          <label>
            Title
            <input maxLength={200} value={fields.title} onChange={(e) => patch({ title: e.target.value })} />
          </label>
          <label>
            Note
            <textarea rows={7} value={fields.body} onChange={(e) => patch({ body: e.target.value })} />
          </label>
          <label>
            Summary (optional)
            <input value={fields.summary} onChange={(e) => patch({ summary: e.target.value })} />
          </label>
          <label>
            Topics, separated by commas
            <input
              value={labels}
              onChange={(e) => {
                setLabels(e.target.value)
                setSaved(false)
              }}
            />
          </label>
          {!!base.dates.length && <p>Dates as written · {base.dates.join(' · ')}</p>}
          {base.urls.map((url) => (
            <span key={url}>{url}</span>
          ))}
          {Object.entries(groups).map(([group, items]) => (
            <fieldset key={group}>
              <legend>{group}</legend>
              {items?.map((s) => {
                const checked = fields.selected.includes(s.id)
                return (
                  <div key={s.id}>
                    <label className="ci-option">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => patch(selectSuggestion(fields, base.suggestions, s, e.target.checked))}
                      />
                      <span>
                        {s.name}
                        <small>{s.reason}</small>
                      </span>
                    </label>
                    {checked &&
                      s.kind === 'person' &&
                      /^[\p{L} '-]+$/u.test(s.mention) &&
                      s.name.toLowerCase() !== s.mention &&
                      !fields.body.toLowerCase().includes(s.name.toLowerCase()) && (
                        <button
                          className="knowledge-text-button"
                          onClick={() => {
                            const match = new RegExp('(?<![\\p{L}])' + s.mention + '(?![\\p{L}])', 'iu')
                            patch({ body: fields.body.replace(match, () => s.name) })
                          }}
                        >
                          Use “{s.name}” in note
                        </button>
                      )}
                    {checked && s.kind === 'person' && (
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
                    )}
                  </div>
                )
              })}
              {items?.[0]?.group && <small>Leave unchecked to skip.</small>}
            </fieldset>
          ))}
          {base.status === 'review' && (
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
              <p>
                {edited
                  ? 'Save your draft before matching names.'
                  : 'Check the suggested matches above before filing. This replaces suggestions for this name.'}
              </p>
              <button
                className="knowledge-button"
                disabled={stale || edited || !mention.trim() || !query.trim()}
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
                Send the saved draft, context, photos and permitted related titles to OpenAI. Save edits first. Estimated
                spend this month ${view.spent.toFixed(2)} of ${view.budget}.
              </p>
              <button className="knowledge-button" disabled={stale || edited} onClick={() => void submit('enhance')}>
                Send and propose revision
              </button>
            </details>
          )}
          <div className="ci-actions">
            <button
              disabled={stale || !fields.body.trim() || !fields.title.trim()}
              className="knowledge-button is-primary"
              onClick={() => void submit('approve')}
            >
              <Check />
              Approve & save
            </button>
            <button className="knowledge-button" disabled={stale} onClick={() => void submit('save')}>
              Save draft
            </button>
            {saved && <span role="status">Draft saved</span>}
          </div>
        </>
      )}
    </div>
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
  const [pending, setPending] = useState(false)
  const [active, setActive] = useState('')
  const [text, setText] = useState(''),
    [context, setContext] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const sequence = useRef(0),
    uploadId = useRef('')
  const cancelRefresh = useCallback(() => {
    sequence.current++
  }, [])
  const refresh = useCallback(async () => {
    const seq = ++sequence.current
    try {
      const data = await request()
      if (seq === sequence.current) setView(data)
    } catch (e) {
      if (seq === sequence.current) setError((e as Error).message)
    }
  }, [])
  useEffect(() => {
    if (pending) return
    void refresh()
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 4500)
    return () => {
      clearInterval(timer)
      cancelRefresh()
    }
  }, [pending, refresh, cancelRefresh])
  const command: Command = async (body) => {
    setPending(true)
    setError('')
    try {
      const data = await request(body)
      setView(data)
      return data
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  async function create() {
    if (files.reduce((n, f) => n + f.size, 0) > maxCaptureBytes) {
      setError('Use up to 64 MiB per note.')
      return
    }
    setPending(true)
    try {
      const id = (uploadId.current ||= crypto.randomUUID())
      const data = await command({
        action: 'create',
        upload: { id, text, context, createdAt: Date.now(), files: await Promise.all(files.map(encode)) },
      })
      if (data) {
        setActive(id)
        setText('')
        setContext('')
        setFiles([])
        uploadId.current = ''
      }
    } catch (e) {
      setError((e as Error).message)
      setPending(false)
    }
  }
  const current = view?.entries.find((x) => x.id === active)
  return (
    <div className="ci">
      {!writer && <p>Use the writable Worldview window to edit captures.</p>}
      {error && (
        <p role="alert">
          {error}{' '}
          <button
            className="knowledge-text-button"
            onClick={() => {
              setError('')
              void refresh()
            }}
          >
            Refresh
          </button>
        </p>
      )}
      {!view ? (
        !error && <p role="status">Loading Inbox…</p>
      ) : (
        <fieldset className="ci-shell" disabled={pending || !writer}>
          {current ? (
            <Editor
              key={current.id + (current.status === 'processing' ? '-pending' : '')}
              item={current}
              view={view}
              command={command}
              back={() => {
                setError('')
                setActive('')
              }}
            />
          ) : (
            <>
              <div
                className="ci-composer"
                onChange={() => {
                  uploadId.current = ''
                }}
              >
                <textarea
                  aria-label="New capture"
                  placeholder="Write a thought or paste a link…"
                  value={text}
                  rows={4}
                  onChange={(e) => setText(e.target.value)}
                />
                <input
                  aria-label="Context"
                  placeholder="Add context, like a person or project (optional)"
                  value={context}
                  onChange={(e) => setContext(e.target.value)}
                />
                <input
                  hidden
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/heic,image/webp,audio/*,.m4a,.pdf"
                  ref={fileInput}
                  onChange={(e) => setFiles([...(e.target.files ?? [])])}
                />
                {files.map((file, i) => (
                  <small key={i}>
                    {i + 1}. {file.name}{' '}
                    <button
                      className="knowledge-text-button"
                      onClick={() => {
                        setFiles(files.filter((_, j) => i !== j))
                        uploadId.current = ''
                      }}
                    >
                      Remove
                    </button>
                  </small>
                ))}
                <div className="ci-actions">
                  <button className="knowledge-button" onClick={() => fileInput.current?.click()}>
                    <Paperclip />
                    Audio, photos or PDF
                  </button>
                  <button
                    className="knowledge-button is-primary"
                    disabled={!text.trim() && !files.length}
                    onClick={() => void create()}
                  >
                    <NotePencil />
                    Prepare draft
                  </button>
                </div>
              </div>
              <h2>Awaiting approval</h2>
              {!view.entries.some((x) => x.status !== 'filed') && (
                <p className="ci-meta">No drafts waiting. New captures stay here until you approve them.</p>
              )}
              {(['pending', 'filed'] as const).map((section) => (
                <div key={section}>
                  {section === 'filed' && view.entries.some((x) => x.status === 'filed') && <h2>Filed notes</h2>}
                  {view.entries
                    .filter((x) => (x.status === 'filed') === (section === 'filed'))
                    .map((x) => (
                      <button className="ci-row" key={x.id} onClick={() => setActive(x.id)}>
                        <span>
                          {x.fields.title || x.files[0]?.name || 'Untitled'}
                          <small>
                            {new Date(x.createdAt).toLocaleString()} · {x.mobile ? 'iPhone' : 'Mac'}
                          </small>
                        </span>
                        <small>{statuses[x.status]}</small>
                      </button>
                    ))}
                </div>
              ))}
              <details>
                <summary>
                  <DeviceMobile /> iPhone sync
                </summary>
                {view.channel ? (
                  <>
                    <p>
                      Enter <strong>{view.channel}</strong> in Worldview Capture on your phone. Use the same iCloud account.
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
            </>
          )}
        </fieldset>
      )}
      {pending && <p role="status">Saving…</p>}
    </div>
  )
}
