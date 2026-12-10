import { Fragment, useId, useState } from 'react'
import { Plus, X } from '@phosphor-icons/react'
import { normalizeChannel, type ChannelKind } from './contactChannels.ts'
import './contactChannels.css'

const labels = { emails: 'Email address', phones: 'Phone number', urls: 'Website or profile' }
const inputs = {
  emails: { type: 'email', placeholder: 'name@company.com' },
  phones: { type: 'tel', placeholder: '+1 212 555 0123' },
  urls: { type: 'url', placeholder: 'company.com' },
} as const

export function ContactChannelFields({ kind, value, onChange, disabled = false }: {
  kind: ChannelKind; value: string[]; onChange: (values: string[]) => void; disabled?: boolean
}) {
  const id = useId(), rows = value.length ? value : ['']
  const [errors, setErrors] = useState<Record<number, { value: string; message: string }>>({})
  const label = labels[kind], input = inputs[kind]
  const replace = (index: number, entry: string) => onChange(rows.map((old, n) => n === index ? entry : old))
  return <div className="crm-channel-fields" role="group" aria-label={kind === 'emails' ? 'Email addresses' : kind === 'phones' ? 'Phone numbers' : 'Websites and profiles'}>
    {rows.map((entry, index) => {
      const error = errors[index]?.value === entry ? errors[index].message : ''
      const errorId = `${id}-error-${index}`
      return <Fragment key={index}><div className="crm-channel-row">
        <input id={`${id}-${index}`} aria-label={`${label} ${index + 1}`} type={input.type} inputMode={input.type}
          autoComplete={input.type} spellCheck={false} disabled={disabled} value={entry} placeholder={input.placeholder}
          ref={element => { element?.setCustomValidity(error) }} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
          onChange={event => { event.currentTarget.setCustomValidity(''); replace(index, event.target.value) }}
          onBlur={event => {
            try {
              const next = normalizeChannel(kind, entry)
              event.currentTarget.setCustomValidity('')
              if (next !== entry) replace(index, next)
            } catch (cause) {
              const message = (cause as Error).message
              event.currentTarget.setCustomValidity(message)
              setErrors(previous => ({ ...previous, [index]: { value: entry, message } }))
            }
          }} />
        <button type="button" aria-label={`Remove ${label.toLowerCase()} ${index + 1}`} disabled={disabled}
          onClick={() => { setErrors({}); onChange(rows.filter((_, n) => n !== index)) }}><X size={14} /></button>
      </div>{error && <small id={errorId} className="crm-channel-error" role="alert">{error}</small>}</Fragment>
    })}
    <button className="crm-channel-add" type="button" disabled={disabled} onClick={() => onChange([...rows, ''])}><Plus size={13} />Add {label.toLowerCase()}</button>
    {kind === 'phones' && <small>International format, including + and country code.</small>}
  </div>
}
