import {useState} from 'react'
import catalog from './folderEmoji.json'

const favorites = [...'🌍📚🏛🧠🪐🌿🧭🔭🎨🌊📖✨🦉⏳🪶🔬💡🎓🌌🗺🚀📝🎭🎵']
export function FolderEmoji({choose,disabled}:{choose:(value:string)=>void;disabled:boolean}) {
  const [query,setQuery]=useState(''),[limit,setLimit]=useState(72)
  const term=query.trim().toLowerCase()
  const matches=term ? catalog.filter(([icon,name])=>icon===term || name.includes(term)) :
    [...favorites.map(icon=>catalog.find(([symbol])=>symbol===icon) ?? [icon,icon]),...catalog.filter(([icon])=>!favorites.includes(icon))]
  const custom=/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(term) && term.length<=32 && [...new Intl.Segmenter().segment(term)].length===1
  return <div className="folder-emoji"><input type="search" aria-label="Search emoji or paste your own" placeholder="Search emoji or paste your own…" value={query} onChange={e=>{setQuery(e.target.value);setLimit(72)}}/>
    <div className="folder-emoji-grid">{(custom && !matches.some(([icon])=>icon===term)?[[term,'Use '+term],...matches]:matches).slice(0,limit).map(([icon,name])=><button key={icon} type="button" title={name} aria-label={name} disabled={disabled} onClick={()=>choose(icon)}>{icon}</button>)}</div>
    {!matches.length && !custom && <small>No matching emoji. Try another word or paste an emoji.</small>}
    {matches.length>limit && <button type="button" onClick={()=>setLimit(n=>n+72)}>More emoji</button>}
  </div>
}
