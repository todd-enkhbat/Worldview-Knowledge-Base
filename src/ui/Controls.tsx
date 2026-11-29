import { useEffect, useRef, useState, type ComponentPropsWithRef, type HTMLAttributes } from 'react'
import './controls.css'

type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: 'standard' | 'primary' | 'quiet' | 'danger'
}

export function Button({ variant = 'standard', type = 'button', className = '', ...props }: ButtonProps) {
  return <button {...props} type={type} className={`wv-button ${className}`} data-variant={variant} />
}

export function IconButton({ label, title = label, targetSize = 'compact', children, onFocus, onBlur, onPointerEnter, onPointerLeave, onKeyDown, ...props }: ButtonProps & { label: string; targetSize?: 'compact' | 'touch' }) {
  const [visible, setVisible] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  function show() { clearTimeout(timer.current); timer.current = setTimeout(() => setVisible(true), 450) }
  function hide() { clearTimeout(timer.current); setVisible(false) }
  return <Button {...props} aria-label={label} data-icon-only data-size={targetSize}
    onFocus={event => { onFocus?.(event); if (event.currentTarget.matches(':focus-visible')) show() }}
    onBlur={event => { onBlur?.(event); hide() }}
    onPointerEnter={event => { onPointerEnter?.(event); if (event.pointerType !== 'touch') show() }}
    onPointerLeave={event => { onPointerLeave?.(event); hide() }}
    onKeyDown={event => {
      onKeyDown?.(event)
      if (event.key === 'Escape' && visible) { event.preventDefault(); event.stopPropagation(); hide() }
    }}>
    {children}{visible && title && <span className="wv-icon-tooltip" role="tooltip" aria-hidden="true">{title}</span>}
  </Button>
}

export function ActionStatus(props: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} role="status" aria-live="polite" aria-atomic="true" />
}
