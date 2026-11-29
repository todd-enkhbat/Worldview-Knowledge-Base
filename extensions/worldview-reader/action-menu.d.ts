export interface ActionItem { label: string; run: () => void; disabled?: boolean; danger?: boolean }
export function bindActionMenu(options: { target: HTMLElement; trigger: HTMLButtonElement; label?: string; items: ActionItem[] | (() => ActionItem[]) }): () => void

export function createActionTrigger(doc: Document): HTMLButtonElement
