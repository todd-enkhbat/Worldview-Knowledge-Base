import { ArrowsOutSimple, ArrowUp } from '@phosphor-icons/react'
import './controls.css'

export function captureShortcutModifier() {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'
}

interface CaptureActionsProps {
  surface: 'today' | 'panel'
  disabled: boolean
  canSave: boolean
  saving: boolean
  retryingDraft?: boolean
  onExpand: () => void
  onSave?: () => void
  secondarySave?: boolean
}

export function CaptureActions({ surface, disabled, canSave, saving, retryingDraft = false, onExpand, onSave, secondarySave }: CaptureActionsProps) {
  const today = surface === 'today'
  const saveLabel = saving ? 'Saving…' : retryingDraft ? 'Retry save' : 'Save thought'
  return <>
    <button type="button" className={today ? 'knowledge-button knowledge-expand-thought' : 'chat-expand-note'} disabled={disabled} onClick={onExpand} title="Continue in Writing">
      <ArrowsOutSimple size={16} aria-hidden="true" />Open full editor
    </button>
    <button type={onSave ? 'button' : 'submit'} className={today ? 'knowledge-button is-primary knowledge-save-thought' : 'chat-local-save' + (secondarySave ? '' : ' is-primary')} disabled={disabled || !canSave} onClick={onSave} title={`${saveLabel} (${captureShortcutModifier()} + Enter)`}>
      <span className="wv-capture-save-label" data-idle-label="Save thought"><span>{saveLabel}</span></span>{today && <ArrowUp size={16} aria-hidden="true" />}
    </button>
  </>
}
