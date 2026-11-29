import { useState } from 'react'
import { ActionMenu } from '../ui/ActionMenu.tsx'
import { crmCommand, crmMessage } from './client.ts'
import { CrmDialog } from './CrmControls.tsx'
import type { CrmBase, CrmCollection } from './types.ts'

/** Delete always means recoverable Trash. Only large actions need an extra review. */
export function CrmDeleteButton({ collection, record, label = 'Delete', disabled = false, important = false, onDeleted, onChanged }: { collection: CrmCollection; record: CrmBase; label?: string; disabled?: boolean; important?: boolean; onDeleted?: () => void; onChanged?: () => void }) {
  const [confirming, setConfirming] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [deleted, setDeleted] = useState<CrmBase | null>(null)
  async function run(restore = false) {
    if (busy || disabled) return
    setBusy(true); setError('')
    try {
      const result = await crmCommand({ operation: restore ? 'restore' : 'archive', collection, id: record.id, expectedRecordRevision: (restore ? deleted : record)?.revision })
      if (!result.record) throw Error('The delete receipt was incomplete. Refresh this record before trying again.')
      setConfirming(false); setDeleted(restore ? null : result.record); onChanged?.(); if (!restore) onDeleted?.()
    } catch (cause) { setError(crmMessage(cause)) } finally { setBusy(false) }
  }
  return <span className="crm-delete-control">{deleted ? <span role="status">Moved to Trash. <button type="button" className="crm-link-button" disabled={busy || disabled} onClick={() => void run(true)}>Undo</button></span> : <ActionMenu label={label + ' actions'} disabled={busy || disabled} items={[{ label, danger: true, disabled: busy || disabled, run: () => important ? setConfirming(true) : void run() }]} />}{error && <span role="alert" className="crm-error">{error}</span>}{confirming && <CrmDialog title="Move this record to Trash?" onClose={() => { if (!busy) setConfirming(false) }}><p>This record has substantial linked content. Its notes, history, and connected records stay saved. You can restore it from CRM Trash.</p><div className="crm-dialog-actions"><button type="button" className="crm-button" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button><button type="button" className="crm-button" disabled={busy || disabled} onClick={() => void run()}>Move to Trash</button></div>{error && <p role="alert">{error}</p>}</CrmDialog>}</span>
}
