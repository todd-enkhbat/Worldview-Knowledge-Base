import { useEffect, useState } from 'react'
import { catalogCover } from './catalogCover.ts'
import { editionIsbn, editionCoverCandidates, rankedEditions, type EditionResult } from './catalog.ts'
import type { ShelfBook } from './types.ts'

export function CoverLookup({book,disabled,onChoose}:{book:ShelfBook;disabled:boolean;onChoose:(file:File)=>Promise<void>}) {
  const [open,setOpen]=useState(false),[url,setUrl]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [preview,setPreview]=useState<{file:File;url:string;width:number;height:number}|null>(null)
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url)},[preview])
  async function show(response:Response) {
    if(!response.ok){const body=await response.json().catch(()=>({}));throw Error(body.error||'Cover unavailable.')}
    const blob=await response.blob(),file=new File([blob],'book-cover.'+(blob.type==='image/png'?'png':'jpg'),{type:blob.type})
    const image=new Image(),imageUrl=URL.createObjectURL(file)
    try{image.src=imageUrl;await image.decode();if(image.naturalWidth<80||image.naturalHeight<100)throw Error('The catalog returned a placeholder. Try a publisher link.');setPreview({file,url:imageUrl,width:image.naturalWidth,height:image.naturalHeight})}catch(error){URL.revokeObjectURL(imageUrl);throw error}
  }
  async function find(fromPage=false){
    setBusy(true);setError('');setPreview(null)
    try {
      if(fromPage){await show(await fetch('/api/book-catalog/page-cover',{method:'POST',headers:{'content-type':'application/json','x-wv-client':'bookshelf'},body:JSON.stringify({url})}));return}
      const query=book.isbn||[book.title,book.authors[0]].filter(Boolean).join(' ')
      const results=await Promise.allSettled(['openlibrary','google'].map(async provider=>{
        const response=await fetch('/api/book-catalog/visual?'+new URLSearchParams({provider,q:query.slice(0,240)}))
        if(!response.ok)throw Error('Catalog unavailable')
        return (await response.json()).results as EditionResult[]
      }))
      const rows=rankedEditions(results.flatMap(result=>result.status==='fulfilled'?result.value:[]),query)
      const isbn = editionIsbn(book.isbn)
      const editions = isbn ? rows.filter(row => editionIsbn(row.edition.isbn) === isbn) : rows.slice(0,1)
      const urls=[...(isbn?['/api/book-catalog/isbn-cover?isbn='+encodeURIComponent(book.isbn)]:[]),...editions.slice(0,3).flatMap(row=>editionCoverCandidates(row.edition))]
      const cover = await catalogCover(urls)
      if (cover) { await show(new Response(cover)); return }
      if(book.url){try{await show(await fetch('/api/book-catalog/page-cover',{method:'POST',headers:{'content-type':'application/json','x-wv-client':'bookshelf'},body:JSON.stringify({url:book.url})}));return}catch{/* Allow a different listing below. */}}
      throw Error('No catalog cover was available. Paste a publisher, bookseller or direct image link below.')
    }catch(error){setError(error instanceof Error?error.message:'Could not find a cover.')}finally{setBusy(false)}
  }
  return <div className="book-cover-lookup"><button type="button" disabled={disabled} onClick={()=>setOpen(!open)} aria-expanded={open}>Find cover</button>{open&&<div>
    <button type="button" disabled={disabled||busy} onClick={()=>void find()}>{busy?'Finding cover…':'Search by title or ISBN'}</button>
    <label>Publisher page or image link<input type="url" value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://…"/></label>
    <button type="button" disabled={disabled||busy||!url.trim()} onClick={()=>void find(true)}>Preview cover from link</button>
    {error&&<p role="status">{error}</p>}
    {preview&&<><small>{preview.width} × {preview.height} px{preview.width < 260 ? ' · Low resolution' : ''}</small><img src={preview.url} alt={'Cover preview for '+book.title} style={{maxWidth:'100%',maxHeight:220,objectFit:'contain'}}/><button type="button" disabled={disabled||busy} onClick={async()=>{setBusy(true);try{await onChoose(preview.file);setOpen(false)}catch(error){setError(String(error))}finally{setBusy(false)}}}>Use this cover</button><p>Save changes to keep the selected cover.</p></>}
  </div>}</div>
}
