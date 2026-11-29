import { useEffect, useId, useState } from 'react'
import { crmGet } from './client.ts'
import { CrmAvatar } from './CrmControls.tsx'
import type { CompanySuggestion } from '../../server/crmCompanySuggestions.ts'

export function CompanyPicker({ value, onChange, onSelect }: { value: string; onChange: (value: string) => void; onSelect: (company: CompanySuggestion) => void }) {
  const id = useId(), [open, setOpen] = useState(false), [rows, setRows] = useState<CompanySuggestion[]>([]), [selected, setSelected] = useState(-1), [message, setMessage] = useState('')
  useEffect(() => {
    if (!open || value.trim().length < 2) return
    const controller = new AbortController()
    let alive = true, onlineStarted = false
    setRows([]); setSelected(-1); setMessage('Searching companies…')
    const load = (online: boolean) => crmGet<{ suggestions: CompanySuggestion[]; message?: string }>('company-suggestions?q=' + encodeURIComponent(value.trim()) + (online ? '&online=true' : ''), { signal: controller.signal }).then(result => { if (alive && (online || !onlineStarted)) { setRows(result.suggestions); setMessage(result.message || (result.suggestions.length ? '' : 'No matches. You can keep your own company name.')) } }).catch(() => { if (alive && !controller.signal.aborted) setMessage('Online search is unavailable. You can keep your own company name.') }).finally(() => { if (online) clearTimeout(deadline) })
    void load(false)
    const timer = setTimeout(() => { onlineStarted = true; void load(true) }, 280)
    const deadline = setTimeout(() => { if (alive) { alive = false; controller.abort(); setMessage('Online search took too long. Try typing again, or keep your own name.') } }, 9000)
    return () => { alive = false; controller.abort(); clearTimeout(timer); clearTimeout(deadline) }
  }, [value, open])
  const choose = (row: CompanySuggestion) => { setOpen(false); onSelect(row) }
  return <div className="crm-company-picker"><input required autoFocus role="combobox" aria-label="School or organization" aria-autocomplete="list" aria-controls={id} aria-expanded={open && rows.length > 0} aria-activedescendant={open && selected >= 0 ? `${id}-${selected}` : undefined} value={value} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onChange={event => { onChange(event.target.value); setOpen(true) }} onKeyDown={event => {
    if (!open) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false) }
    else if (rows.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setSelected(previous => previous < 0 ? (event.key === 'ArrowDown' ? 0 : rows.length - 1) : (previous + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length) }
    else if (event.key === 'Enter' && selected >= 0 && rows[selected]) { event.preventDefault(); choose(rows[selected]) }
  }} />{open && value.trim().length >= 2 && <div className="crm-company-options"><div id={id} role="listbox" aria-label="Company suggestions">{rows.map((row, index) => <button key={row.id || row.website} id={`${id}-${index}`} role="option" aria-selected={selected === index} type="button" onMouseDown={event => event.preventDefault()} onClick={() => choose(row)}>{row.logoAssetId ? <CrmAvatar organization name={row.name} assetId={row.logoAssetId} /> : <span className="crm-company-option-mark">{row.name.slice(0, 1)}{row.logoUrl && <img src={row.logoUrl} alt="" referrerPolicy="no-referrer" onError={event => { event.currentTarget.style.display = 'none' }} />}</span>}<span><strong>{row.name}</strong><small>{row.domain || 'Website not saved'} · {row.source === 'CRM' ? 'In your CRM' : 'Online · ' + row.source}</small></span></button>)}</div>{message && <small role="status">{message}</small>}</div>}</div>
}
