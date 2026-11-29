import { CompanyEventPicker } from './CompanyEventPicker.tsx'
import './companyActivity.css'
import { CrmDeleteButton } from './CrmDeleteButton.tsx'
import { CrmRichText, CrmRichTextView } from './CrmRichText.tsx'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { crmCommand, crmMessage, type CrmDetail } from './client.ts'
import type { CrmCommand } from './types.ts'

export function CompanyActivity({ companyId, related, writer, onChanged, kind, active = true }: {
  active?: boolean
  companyId: string
  related?: CrmDetail['related']
  writer: boolean
  onChanged: () => void
  kind: 'interactions' | 'tasks'
}) {
  const [title, setTitle] = useState(''), [body, setBody] = useState('')
  const [date, setDate] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const [interactionType, setInteractionType] = useState('event')
  const editor = useRef<{ focus: () => void } | null>(null)
  useEffect(() => { if (creating) editor.current?.focus() }, [creating])
  const tasks = kind === 'tasks'
  const canWrite = writer && !!related && !busy

  async function run(command: Omit<CrmCommand, 'commandId'>, success: string) {
    if (!canWrite) return false
    setBusy(true)
    setError(false)
    setMessage('')
    try {
      await crmCommand(command)
      onChanged()
      setMessage(success)
      return true
    } catch (failure) {
      setError(true)
      setMessage(crmMessage(failure))
      return false
    } finally { setBusy(false) }
  }

  function add(event?: FormEvent) {
    event?.preventDefault()
    if (!(tasks ? title.trim() : body.trim())) return
    const summary = tasks ? title.trim() : body.replace(/[*_`#>]/g, '').split('\n').find(line => line.trim())?.trim().slice(0, 300) || 'Interaction'
    const timestamp = date ? new Date(tasks ? date + 'T12:00:00' : date).getTime() : null
    const occurred = timestamp ?? Date.now()
    const command: Omit<CrmCommand, 'commandId'> = tasks
      ? { operation: 'create', collection: 'tasks', record: { title: title.trim(), body, bodyFormat: 'markdown', dueAt: timestamp, entityRefs: [{ type: 'company', id: companyId }] } }
      : { operation: 'create', collection: 'interactions', record: { title: summary, body, bodyFormat: 'markdown', type: interactionType, status: occurred > Date.now() ? 'scheduled' : 'logged', companyIds: [companyId], personIds: [], startAt: occurred, occurredAt: occurred > Date.now() ? null : occurred } }
    void run(command, tasks ? 'Task added.' : interactionType === 'event' ? 'Event created and attached.' : 'Interaction saved.').then(ok => {
      if (ok) { setTitle(''); setDate(''); setBody(''); setCreating(false); setInteractionType('event') }
    })
  }

  return <div className="crm-company-activity">
    {!tasks && <header className="crm-event-heading"><strong>{creating ? 'New interaction' : 'Find an event'}</strong>
      <button type="button" className="crm-button" aria-expanded={creating} disabled={!creating && !canWrite} onClick={() => setCreating(value => !value)}>{creating ? 'Find an event' : 'New event'}</button>
    </header>}
    {active && !tasks && !creating && <CompanyEventPicker key={companyId} companyId={companyId} disabled={!canWrite} onChanged={onChanged} />}
    {(tasks || creating) && <form className="crm-form crm-activity-composer" onSubmit={add}>
      {tasks ? <label>Task<input value={title} onChange={event => setTitle(event.target.value)} required /></label> : <select aria-label="Interaction type" value={interactionType} onChange={e => setInteractionType(e.target.value)}>{['event','meeting','call','email','message','introduction'].map(type => <option key={type} value={type}>{type[0].toUpperCase() + type.slice(1)}</option>)}</select>}
      <CrmRichText focusRef={editor} label={tasks ? 'Task context' : 'What happened?'} value={body} onChange={setBody} onSubmit={() => void add()} disabled={!canWrite} />
      <footer><details><summary>{date ? new Date(tasks ? date + 'T12:00:00' : date).toLocaleDateString() : tasks ? 'Add due date' : 'Today'}</summary><label>{tasks ? 'Due date' : 'Date and time'}<input aria-label={tasks ? 'Due date' : 'Interaction date'} type={tasks ? 'date' : 'datetime-local'} value={date} onChange={event => setDate(event.target.value)} /></label>{date && <button type="button" className="crm-link-button" onClick={() => setDate('')}>{tasks ? 'Clear date' : 'Use today'}</button>}</details><button className="crm-button is-primary" disabled={!canWrite || !(tasks ? title.trim() : body.trim())}>{busy ? 'Saving…' : tasks ? 'Add task' : interactionType === 'event' ? 'Create & attach' : 'Save interaction'}</button></footer>
    </form>}
    {message && <p role={error ? 'alert' : 'status'}>{message}</p>}
    {tasks ? related?.tasks.map(task => <article key={task.id}>
      <strong>{task.title}</strong>
      <small>{task.completedAt ? 'Completed' : task.dueAt ? new Date(task.dueAt).toLocaleDateString() : 'No due date'}</small>
      <button type="button" className="crm-button" disabled={!canWrite}
        onClick={() => void run({ operation: 'complete_task', id: task.id, expectedRecordRevision: task.revision, completed: !task.completedAt }, task.completedAt ? 'Task reopened.' : 'Task completed.')}>{task.completedAt ? 'Reopen' : 'Complete'}</button><CrmDeleteButton collection="tasks" record={task} label="Delete task" disabled={!canWrite} onChanged={onChanged} />
    </article>) : related?.interactions.map(activity => <article key={activity.id}>
      <strong>{activity.title}</strong><small>{activity.startAt ? new Date(activity.startAt).toLocaleString() : activity.status}</small>
      {activity.body && <CrmRichTextView value={activity.body} />}<CrmDeleteButton collection="interactions" record={activity} label="Delete interaction" disabled={!canWrite} onChanged={onChanged} />
    </article>)}
    {related && !(tasks ? related.tasks.length : related.interactions.length) && <p className="crm-muted">{tasks ? 'No tasks for this organization yet.' : 'No interactions for this organization yet.'}</p>}
  </div>
}
