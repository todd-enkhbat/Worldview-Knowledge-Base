import { ArrowsOutSimple, ArrowUp } from '@phosphor-icons/react'

interface CaptureActionsProps {
  surface: 'today' | 'panel'
  disabled: boolean
  canSave: boolean
  saving: boolean
  onExpand: () => void
  onSave?: () => void
  secondarySave?: boolean
}

export function CaptureActions({ surface, disabled, canSave, saving, onExpand, onSave, secondarySave }: CaptureActionsProps) {
  const today = surface === 'today'
  return <>
    <button type="button" className={today ? 'knowledge-button knowledge-expand-thought' : 'chat-expand-note'} disabled={disabled} onClick={onExpand} title="Continue in Writing">
      <ArrowsOutSimple size={16} aria-hidden="true" />Open full editor
    </button>
    <button type={onSave ? 'button' : 'submit'} className={today ? 'knowledge-button is-primary knowledge-save-thought' : 'chat-local-save' + (secondarySave ? '' : ' is-primary')} disabled={disabled || !canSave} onClick={onSave}>
      <span>{saving ? 'Saving…' : 'Save thought'}</span>{today && <ArrowUp size={16} aria-hidden="true" />}
    </button>
  </>
}
