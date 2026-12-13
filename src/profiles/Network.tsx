import { ArrowUpRight, CaretLeft, CaretRight, Graph, Planet } from '@phosphor-icons/react'
import { useState, type CSSProperties } from 'react'
import { useWorkspace } from '../workspace/state.ts'
import { graph2dHref } from '../world/spatialGraph.ts'
import type { GraphModel, GraphNode } from '../reading/graphModel.ts'
import type { FileRecord } from './directory.ts'
import { Portrait } from './Artwork.tsx'
import { profileHref } from './identity.ts'

export function nodeHref(node: GraphNode) {
  if (node.bookId) return '#/bookshelf?book=' + encodeURIComponent(node.bookId)
  if (node.writingId) return '#/write?doc=' + encodeURIComponent(node.writingId)
  if (node.source) return '#/library?source=' + encodeURIComponent(node.source.id)
  return profileHref(node.profileKey ?? node.key)
}
export function GraphLinks({file}:{file:FileRecord}) {
  if (file.graphKey.startsWith('crm:')) return null
  return <>
    <a className="pf-btn" href={graph2dHref(file.graphKey)}><Graph/>2D graph</a>
    <a className="pf-btn" href={'#/explore?node='+encodeURIComponent(file.graphKey)}
      onClick={() => useWorkspace.setState({returnHash: location.hash})}><Planet/>Explore in 3D</a>
  </>
}

export function neighbors(file:FileRecord, graph:GraphModel) {
  return [...graph.adjacent.get(file.graphKey) ?? []].map(key => graph.byKey.get(key)!)
    .sort((a,b) => Number(!!b.thinker)-Number(!!a.thinker) || Number(!!b.bookId)-Number(!!a.bookId) || a.title.localeCompare(b.title))
}

type Props = { file:FileRecord; graph:GraphModel; lookup:Map<string,FileRecord>; open:(key:string)=>string }
export function Network({file, graph, lookup, open}:Props) {
  const [page,setPage] = useState(0)
  const all = neighbors(file,graph)
  const last = Math.max(0,Math.ceil(all.length/8)-1), current = Math.min(page,last)
  const pageNodes = all.slice(current*8, current*8+8)
  // Allocate a distinct hit area for each label, including two-line names at 320px.
  const slots = [[50,15],[83,17],[84,50],[83,83],[50,85],[17,83],[16,50],[17,17]]
  const arrangements = [[],[0],[2,6],[0,3,5],[0,2,4,6],[0,2,3,5,6],[1,2,3,5,6,7],[0,1,2,3,5,6,7],[0,1,2,3,4,5,6,7]]
  const positions = pageNodes.map((node,i) => {
    const [x,y] = slots[arrangements[pageNodes.length][i]]
    return {node,x,y}
  })
  return <div className="pf-network">
    <div className="pf-network-stage">
      <svg viewBox="0 0 100 100" aria-hidden="true" preserveAspectRatio="none">
        {[16,26,36,46].map(r=><circle key={r} cx="50" cy="50" r={r} />)}
        {positions.map(({x,y,node}) => <line key={node.key} x1="50" y1="50" x2={x} y2={y}/>)}
      </svg>
      <a className="pf-hub" href={open(file.key)}><Portrait file={file}/><strong>{file.name}</strong></a>
      {positions.map(({node,x,y}) => {
        const other = lookup.get(node.key)
        const kind = other ? other.role : node.bookId ? 'Book' : node.writingId ? 'Writing' : 'Source'
        return <a key={node.key} className="pf-satellite" href={other ? open(other.key) : nodeHref(node)}
          style={{left:x+'%',top:y+'%','--point':node.bookId ? '#ffcb78' : other?.concept ? '#bea7ff' : other ? '#88e1cb' : '#b7d8ff'} as CSSProperties}
          title={node.title+' · '+kind}>
          {other ? <Portrait file={other}/> : <i/>}<span>{node.title}</span>
        </a>
      })}
      {!all.length && <p>No connections yet. Add a mention or relationship to see it here.</p>}
    </div>
    <footer><a href={open(file.key)}>Open file <ArrowUpRight size={15}/></a>
      <span>{all.length} {all.length===1?'connection':'connections'}</span>
      {last>0 && <div><button aria-label="Previous connections" disabled={!current} onClick={()=>setPage(current-1)}><CaretLeft/></button>
        {current+1} / {last+1}<button aria-label="Next connections" disabled={current===last} onClick={()=>setPage(current+1)}><CaretRight/></button></div>}
    </footer>
  </div>
}
