import { WorldviewMark } from '../workspace/WorldviewMark.tsx'
import './loading.css'

export function Opening({ theme }: { theme: string }) {
  return <div className="workspace-boot wv-opening" data-theme={theme} role="status">
    <span className="wv-orbit"><WorldviewMark /></span>
    <strong>Worldview</strong><p>Opening your saved workspace…</p>
  </div>
}

export function Loading({ label, shape = 'rows' }: { label: string; shape?: 'rows' | 'page' | 'shelf' | 'canvas' }) {
  return <div className="wv-loading" role="status" data-shape={shape}>
    <span className="knowledge-sr-only">{label}</span>
    <div aria-hidden="true"><i /><i /><i /><i /><i /><i /></div>
  </div>
}
