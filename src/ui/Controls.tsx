import type { ComponentPropsWithRef, HTMLAttributes } from 'react'
import './controls.css'

type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: 'standard' | 'primary' | 'quiet'
}

export function Button({ variant = 'standard', type = 'button', className = '', ...props }: ButtonProps) {
  return <button {...props} type={type} className={`wv-button ${className}`} data-variant={variant} />
}

export function IconButton({ label, title = label, ...props }: ButtonProps & { label: string }) {
  return <Button {...props} aria-label={label} title={title} data-icon-only />
}

export function ActionStatus(props: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} role="status" aria-live="polite" aria-atomic="true" />
}
