import { useId, type CSSProperties } from 'react'
import { CrmAvatar } from '../crm/CrmControls.tsx'
import type { FileRecord } from './directory.ts'

/** Real portraits take precedence. Missing images get an ink monogram, ideas get a geometric print. */
export function Portrait({ file }: { file: FileRecord }) {
  const seed = Array.from(file.key).reduce((n,c) => (n*31 + c.charCodeAt(0)) >>> 0, 0)
  const colors = ['#ff896b','#8c93ff','#a9c5a8','#fec469','#e1b2e2','#85d1de','#92a5ce','#d8cfad']
  const style = { '--ink-a': colors[seed%8], '--ink-b': colors[(seed+3+(seed%3))%8] } as CSSProperties
  return <span className="pf-print" style={style} aria-hidden="true">
    {file.image ? <img loading="lazy" src={file.image} alt="" /> : file.concept ?
      <svg viewBox="0 0 200 200" fill="none" stroke="currentColor" strokeWidth=".85">
        {Array.from({length:24},(_,i) => <ellipse key={i} cx={100 + seed%28} cy="100" rx={27 + seed%25} ry="82" transform={'rotate('+(i*(4+seed%5))+' 100 100)'}/>)}
      </svg> : <CrmAvatar size={128} name={file.name} assetId={file.contact?.avatarAssetId}/>}
  </span>
}

/** Decorative, non-looping orbital linework. Pointer motion is handled by CSS transforms on the parent. */
export function Spectrum() {
  const id = useId()
  return <div className="pf-spectrum" aria-hidden="true">
    <div className="pf-pigment" />
    <svg className="pf-orbits" viewBox="0 0 600 260" fill="none">
      <defs><radialGradient id={id} cx=".28" cy=".2" r=".88">
        <stop stopColor="white"/><stop offset=".52" stopColor="#fff5ce"/><stop offset=".82" stopColor="#ffb57b"/><stop offset="1" stopColor="#ed714f"/>
      </radialGradient></defs>
      <g transform="rotate(-16 312 130)" stroke="currentColor" strokeWidth=".8">
        {Array.from({length:16},(_,i) => <ellipse key={i} cx="312" cy="130" rx={130+i*10} ry={48+i*3.4} transform={'rotate('+(i*2.5-25)+' 312 130)'}/>)}
      </g>
      <circle cx="312" cy="130" r="44" fill={'url(#'+id+')'}/>
      <circle cx="513" cy="60" r="6" fill="currentColor"/>
    </svg>
  </div>
}
