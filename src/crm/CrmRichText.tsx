import { useEffect, useLayoutEffect, useRef } from 'react'
import { mountCrmEditor, renderCrmText } from './richText.ts'
export function CrmRichText({ value, onChange, label, disabled = false, onSubmit, focusRef, librarySearch }: { librarySearch?: (query: string) => Promise<{ label:string; href:string; kind:string }[]>; value: string; onChange: (value: string) => void; label: string; disabled?: boolean; onSubmit?: () => void; focusRef?: React.RefObject<{ focus: () => void } | null> }) {
  const host = useRef<HTMLDivElement>(null), editor = useRef<ReturnType<typeof mountCrmEditor> | null>(null), callbacks = useRef({ onChange, onSubmit, librarySearch })
  useLayoutEffect(() => { callbacks.current = { onChange, onSubmit, librarySearch } })
  const libraryMentions = !!librarySearch
  useEffect(() => {
    const instance = mountCrmEditor(host.current!, { toolbar: false, label, libraryMentions, searchMentions: libraryMentions ? query => callbacks.current.librarySearch!(query) : undefined, onChange: value => callbacks.current.onChange(value), onSubmit: () => callbacks.current.onSubmit?.() })
    editor.current = instance
    if (focusRef) focusRef.current = instance
    return () => { instance.destroy(); editor.current = null; if (focusRef) focusRef.current = null }
  }, [label, focusRef, libraryMentions])
  useEffect(() => { editor.current?.setValue(value) }, [value, label])
  useEffect(() => { editor.current?.setDisabled(disabled) }, [disabled, label])
  return <div ref={host} />
}
export function CrmRichTextView({ value }: { value: string }) { const host = useRef<HTMLDivElement>(null); useEffect(() => { renderCrmText(host.current!, value) }, [value]); return <div ref={host} /> }
