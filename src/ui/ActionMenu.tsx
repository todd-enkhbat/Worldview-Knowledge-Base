import { useEffect, useRef } from 'react'
import { DotsThree } from '@phosphor-icons/react'
import { bindActionMenu, type ActionItem } from '../../extensions/worldview-reader/action-menu.js'
import '../../extensions/worldview-reader/action-menu.css'
import './controls.css'
export function ActionMenu({ label, items, disabled = false, scope = '.crm-person-tasks>div,article,tr,[data-action-scope],.crm-affiliation-box-row,.crm-entity-inspector,.crm-person-inspector,.writing-file-entry,.hierarchy-tree-row,.writing-studio-header' }: { label: string; items: ActionItem[]; disabled?: boolean; scope?: string }) {
  const trigger = useRef<HTMLButtonElement>(null), latest = useRef(items)
  latest.current = items
  useEffect(() => {
    const button = trigger.current
    if (!button) return
    const target = button.closest<HTMLElement>(scope) ?? button.parentElement!
    return bindActionMenu({ trigger: button, target, label, items: () => latest.current })
  }, [label, scope])
  return <button type="button" className="wv-action-trigger" ref={trigger} aria-label={label} aria-haspopup="menu" disabled={disabled}><DotsThree weight="bold" /></button>
}
