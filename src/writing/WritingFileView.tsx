import { useState } from 'react'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { readWritingFile } from './media.ts'
export function WritingFileView({ node }: NodeViewProps) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const name = String(node.attrs.name || 'Attachment')
  return <NodeViewWrapper className="writing-file-block" contentEditable={false}><span data-drag-handle aria-label="Drag attachment">⋮⋮</span><span><strong>{name}</strong><small>{String(node.attrs.mime || 'File')} · {Math.ceil(Number(node.attrs.bytes || 0) / 1024)} KiB</small></span><button type="button" disabled={busy} onClick={() => { setBusy(true); setError(''); void readWritingFile(String(node.attrs.assetId)).then(file => { const url = URL.createObjectURL(file.blob), link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 10000) }).catch(cause => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setBusy(false)) }}>{busy ? 'Opening…' : 'Download'}</button>{error && <p role="alert">{error}</p>}</NodeViewWrapper>
}
