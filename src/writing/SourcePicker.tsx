import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { initializeBookshelf, useBookshelf } from '../bookshelf/store.ts'
import { useKnowledge } from '../knowledge/index.ts'

function query(editor: Editor) {
  const { selection } = editor.state
  if (!selection.empty || !selection.$from.parent.isTextblock || editor.isActive('code') || editor.isActive('codeBlock')) return null
  // Only the two opening brackets and up to 120 characters can match.
  const end = selection.$from.parentOffset
  const before = selection.$from.parent.textBetween(Math.max(0, end - 122), end, '\n', '\ufffc')
  const match = /\[\[([^[\]\n]{0,120})$/.exec(before)
  return match ? { from:selection.from-match[0].length, to:selection.from, text:match[1] } : null
}
export function SourcePicker({editor}:{editor:Editor}) {
  const books = useBookshelf(s=>s.books), sources = useKnowledge(s=>s.sources)
  const [range,setRange] = useState<ReturnType<typeof query>>(null), [selected,setSelected]=useState(0)
  const [position,setPosition]=useState({top:0,left:0}), [error,setError]=useState('')
  const dismissed=useRef('')
  const term=range?.text.trim().toLocaleLowerCase() ?? ''
  const open = !!range
  const choices = useMemo(() => {
    if (!open) return []
    const active = books.filter(book => !book.archivedAt)
    const bookSources = new Set(active.map(book => book.sourceId))
    return [
      ...active.map(b => ({ id:b.id, title:b.title, detail:[b.kind,...b.authors].join(' · '), kind:'book' })),
      ...sources.filter(s => !s.deleted && !s.excluded && !bookSources.has(s.id)).map(s => ({ id:s.id, title:s.title, detail:'Library source', kind:'source' })),
    ].map(row => ({ ...row, text:(row.title + ' ' + row.detail).toLocaleLowerCase() }))
  }, [open, books, sources])
  const rows = useMemo(() => {
    const hits = []
    for (const row of choices) {
      if (row.text.includes(term)) hits.push(row)
      if (hits.length === 8) break
    }
    return hits
  }, [choices, term])
  const live=useRef({range,rows,selected});live.current={range,rows,selected}
  const insert = useCallback((index:number) => {
    const {range,rows}=live.current,row=rows[index]
    if(!range||!row||JSON.stringify(query(editor))!==JSON.stringify(range))return
    editor.chain().focus().insertContentAt({from:range.from,to:range.to},[{type:'text',text:row.title,marks:[{type:'writingMaterialLink',attrs:{id:row.id,kind:row.kind}}]},{type:'text',text:' '}]).run()
    setRange(null)
  }, [editor])
  useEffect(()=>{void initializeBookshelf().catch(()=>setError('Could not load the bookshelf. Close and reopen this document to retry.'))},[])
  useEffect(()=>{
    const dom=editor.view.dom
    function refresh(){
      const next=query(editor), signature=JSON.stringify(next)
      if(!next)dismissed.current=''
      if(signature===dismissed.current)return
      setRange(next);setSelected(0)
      if(next){const rect=editor.view.coordsAtPos(next.to);setPosition({top:Math.max(8,Math.min(innerHeight-300,rect.bottom+6)),left:Math.max(8,Math.min(innerWidth-320,rect.left))})}
    }
    function key(event:KeyboardEvent){
      const state=live.current
      if(!state.range||event.isComposing)return
      if(event.key==='Escape'){dismissed.current=JSON.stringify(state.range);setRange(null)}
      else if(event.key==='ArrowDown'||event.key==='ArrowUp')setSelected((state.selected+(event.key==='ArrowDown'?1:-1)+Math.max(state.rows.length,1))%Math.max(state.rows.length,1))
      else if(event.key==='Enter'&&state.rows[state.selected])insert(state.selected)
      else return
      event.preventDefault();event.stopImmediatePropagation()
    }
    const blur=()=>setRange(null)
    editor.on('transaction',refresh);editor.on('blur',blur);dom.addEventListener('keydown',key,true)
    return()=>{editor.off('transaction',refresh);editor.off('blur',blur);dom.removeEventListener('keydown',key,true)}
  },[editor, insert])
  if(!range)return null
  return createPortal(<div className="writing-crm-picker" style={position} onMouseDown={e=>e.preventDefault()}><header>Books, articles & sources <small>↑ ↓ · Enter · Esc</small></header><div role="listbox" aria-label="Mention a saved source">{rows.map((row,index)=><button type="button" role="option" aria-selected={index===selected} key={row.kind+row.id} onClick={()=>insert(index)}><span><strong>{row.title}</strong><small>{row.detail}</small></span></button>)}</div>{!rows.length&&<p role="status">{error||'No matching saved source. Try its title or author.'}</p>}</div>,editor.view.dom.closest('dialog[open]')??document.body)
}
