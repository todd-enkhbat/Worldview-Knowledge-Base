import { useRef, type PointerEvent } from 'react'

type DialogPointer = PointerEvent<HTMLDialogElement>

function edgesAt(event: DialogPointer, rect: DOMRect) {
  const x = event.clientX - rect.left
  const y = event.clientY - rect.top
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) return ''
  const grip = event.pointerType === 'touch' ? 12 : 7
  return (y < grip ? 'n' : y > rect.height - grip ? 's' : '') +
    (x < grip ? 'w' : x > rect.width - grip ? 'e' : '')
}

export function useBookDialogResize() {
  const drag = useRef<{ id: number; edges: string; rect: DOMRect; x: number; y: number } | null>(null)

  return {
    onPointerDownCapture(event: DialogPointer) {
      const dialog = event.currentTarget
      if (event.button !== 0 || drag.current || (event.target as Element).closest('dialog') !== dialog) return
      const rect = dialog.getBoundingClientRect()
      const edges = edgesAt(event, rect)
      if (!edges) return
      event.preventDefault()
      event.stopPropagation()
      dialog.setPointerCapture(event.pointerId)
      drag.current = { id: event.pointerId, edges, rect, x: event.clientX, y: event.clientY }
    },
    onPointerMove(event: DialogPointer) {
      const dialog = event.currentTarget
      const start = drag.current
      if (!start) {
        const edges = edgesAt(event, dialog.getBoundingClientRect())
        dialog.style.cursor = edges ? edges + '-resize' : ''
        return
      }
      if (event.pointerId !== start.id) return
      const { rect, edges } = start
      const dx = event.clientX - start.x
      const dy = event.clientY - start.y
      const minWidth = Math.min(420, rect.width)
      const minHeight = Math.min(240, rect.height)
      const left = edges.includes('w') ? Math.max(0, Math.min(rect.right - minWidth, rect.left + dx)) : rect.left
      const right = edges.includes('e') ? Math.min(innerWidth, Math.max(left + minWidth, rect.right + dx)) : rect.right
      const top = edges.includes('n') ? Math.max(0, Math.min(rect.bottom - minHeight, rect.top + dy)) : rect.top
      const bottom = edges.includes('s') ? Math.min(innerHeight, Math.max(top + minHeight, rect.bottom + dy)) : rect.bottom
      Object.assign(dialog.style, {
        position: 'fixed', margin: '0', right: 'auto', bottom: 'auto', boxSizing: 'border-box',
        width: (right - left) + 'px', height: (bottom - top) + 'px', maxWidth: '100vw', maxHeight: '100dvh',
        left: 'min(' + left + 'px, max(0px, 100vw - ' + (right - left) + 'px))',
        top: 'min(' + top + 'px, max(0px, 100dvh - ' + (bottom - top) + 'px))',
      })
    },
    onLostPointerCapture(event: DialogPointer) {
      if (drag.current?.id === event.pointerId) drag.current = null
    },
  }
}
