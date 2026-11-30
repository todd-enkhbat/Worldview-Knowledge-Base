import { useEffect, useState } from 'react'
import { loadStanfordEntry, stanfordReference, stanfordUrl, type StanfordEntry } from './stanford.ts'
import './stanfordReference.css'

export function StanfordReference({ name, aliases = [], description = '' }: { name: string; aliases?: string[]; description?: string }) {
  const match = stanfordReference(name, aliases, description)
  return match && <Entry key={match.slug} slug={match.slug} name={name} related={match.related} />
}

function Entry({slug, name, related}: {slug: string; name: string; related: boolean}) {
  const [entry,setEntry] = useState<StanfordEntry | null>(null)
  const [failed,setFailed] = useState(false), [attempt,setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    loadStanfordEntry(slug,controller.signal).then(value => {
      if (!controller.signal.aborted) setEntry(value)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [slug,attempt])
  return <section className="stanford-reference" aria-label="Encyclopedia reference">
    <a href={stanfordUrl(slug)} target="_blank" rel="noreferrer">Stanford Encyclopedia of Philosophy ↗</a>
    <strong className="stanford-entry-title">{entry?.title || (related ? 'Fictional Entities' : name)}</strong>
    {related && <p>Philosophical context for {name}: how can a story refer to a character, and in what sense does that character exist?</p>}
    {entry ? <><blockquote>{entry.introduction}</blockquote><small>{entry.authors.join(' · ')}</small></>
      : failed ? <button type="button" onClick={() => {setFailed(false);setAttempt(n=>n+1)}}>Retry entry preview</button> : <small role="status">Loading entry…</small>}
  </section>
}
