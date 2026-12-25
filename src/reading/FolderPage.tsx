import { crmRichContent } from '../crm/richText.ts'
import { CrmRichText } from '../crm/CrmRichText.tsx'
import { createWritingDocument, validateWritingContent } from '../writing/store.ts'
import { bulkUpdateReadingItems } from './store.ts'
import { FolderEmoji } from './FolderEmoji.tsx'
import type { FolderMaterial } from './FolderMaterials.tsx'
import { useRef, useState } from 'react'
import { Book, Books, Brain, CalendarBlank, CaretRight, Code, Compass, FolderSimple, GearSix, GlobeHemisphereWest, GraduationCap, Heart, Image, Leaf, Lightbulb, NotePencil, Palette, Star, Users } from '@phosphor-icons/react'
import { Markdown } from '../hud/markdown.ts'
import { useWritingAssetUrl } from '../writing/WritingMediaView.tsx'
import { uploadWritingBackground } from '../writing/media.ts'
import { getStore, getWorldGeneration, useRepoStatus } from '../data/repo.ts'
import { createFolder, deleteFolder, updateFolder, useReading } from './store.ts'
import { ReadingDialog } from './ReadingDialog.tsx'
import { canMoveFolder, FOLDER_ICONS, FOLDER_KINDS, folderHref, folderTrail, suggestedFolderIcon } from './hierarchy.ts'
import type { ReadingFolder } from './types.ts'
import './hierarchy.css'

const icons = { folder: FolderSimple, books: Books, book: Book, graduation: GraduationCap, brain: Brain, lightbulb: Lightbulb, palette: Palette, heart: Heart, globe: GlobeHemisphereWest, users: Users, code: Code, calendar: CalendarBlank, star: Star, note: NotePencil, leaf: Leaf, compass: Compass }
export const COVER_PRESETS = { earth: '/brand/earth.jpg', library: '/covers/library.webp', forest: '/covers/forest.webp', architecture: '/covers/architecture.webp', sky: '/galaxy/milky-way.png', none: '' }
export function defaultCover(folder: ReadingFolder): keyof typeof COVER_PRESETS {
  return /books|reading|academ/i.test(folder.name) ? 'library' : /philosoph|civiliz|humanit|art/i.test(folder.name) ? 'architecture' : /life|living|relationship|love/i.test(folder.name) ? 'forest' : /time|eternity|space|t-rex/i.test(folder.name) ? 'sky' : 'earth'
}
export function FolderIcon({ folder, size = 18 }: { folder: ReadingFolder; size?: number }) {
  const { url } = useWritingAssetUrl(folder.iconAssetId ?? null)
  const Icon = icons[(folder.icon ?? suggestedFolderIcon(folder.name)) as keyof typeof icons] ?? FolderSimple
  return url ? <img className="hierarchy-icon-photo" src={url} alt="" width={size} height={size} /> : folder.icon && !Object.hasOwn(icons,folder.icon) ? <span aria-hidden="true" style={{fontSize:size}}>{folder.icon}</span> : <Icon size={size} aria-hidden="true" />
}
export function FolderEditor({ folder, parentId = null, onClose, onSaved, inline = false }: { inline?:boolean; folder?: ReadingFolder; parentId?: string | null; onClose: () => void; onSaved?: (folder: ReadingFolder) => void }) {
  const writer = useRepoStatus(state => state.writer)
  const folders = useReading(state => state.folders)
  const [name, setName] = useState(folder?.name ?? ''), [parent, setParent] = useState(folder?.parentId ?? parentId ?? '')
  const [kind, setKind] = useState(folder?.kind ?? 'folder'), [typeLabel, setTypeLabel] = useState(folder?.typeLabel ?? '')
  const [description, setDescription] = useState(folder?.description ?? ''), [icon, setIcon] = useState(folder?.icon ?? suggestedFolderIcon(folder?.name ?? ''))
  const [iconAssetId, setIconAsset] = useState(folder?.iconAssetId ?? null), [coverAssetId, setCoverAsset] = useState(folder?.coverAssetId ?? null)
  const [coverPreset, setPreset] = useState<keyof typeof COVER_PRESETS>(folder?.coverPreset ?? defaultCover(folder ?? { name } as ReadingFolder)), [position, setPosition] = useState(folder?.coverPosition ?? 50)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [coverChosen, setCoverChosen] = useState(!!folder), [removing, setRemoving] = useState(false)
  const [scope] = useState(() => ({ store: getStore(), generation: getWorldGeneration() }))
  const cover = useWritingAssetUrl(coverAssetId)
  async function startWriting() {
    if (!writer || busy) return
    setBusy(true); setError('')
    try { const doc = await createWritingDocument({ title: name.trim() || 'Untitled note', format: 'note', content: validateWritingContent(crmRichContent(description)) }); if (getStore() !== scope.store || getWorldGeneration() !== scope.generation) return; if (parent) await bulkUpdateReadingItems(['writing:' + doc.id], { folderId: parent }); if (getStore() !== scope.store || getWorldGeneration() !== scope.generation) return; onClose(); location.hash = '#/write?doc=' + encodeURIComponent(doc.id) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  async function upload(file: File | undefined, target: 'icon' | 'cover') {
    if (!file) return
    setBusy(true); setError('')
    try { const id = await uploadWritingBackground(file, scope); if (target === 'icon') setIconAsset(id); else setCoverAsset(id) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const form = <form className="hierarchy-editor" onSubmit={event => {
    event.preventDefault(); setBusy(true); setError('')
    const details = { kind, typeLabel, description, icon, iconAssetId, coverAssetId, coverPreset, coverPosition: position }
    if (!folder && folders.some(entry => !entry.deletedAt && entry.parentId === (parent || null) && entry.name.normalize('NFKC').trim().toLocaleLowerCase().replace(/[-_\s]+/g, ' ') === name.normalize('NFKC').trim().toLocaleLowerCase().replace(/[-_\s]+/g, ' '))) { setError('A page with this name already exists here. Choose another name or parent.'); setBusy(false); return }
    const task = folder ? updateFolder(folder.id, inline ? {kind,typeLabel,parentId:parent || null} : { ...details, name, parentId: parent || null }) : createFolder(name, parent || null, details)
    void task.then(result => { onSaved?.(result); onClose() }).catch(cause => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setBusy(false))
  }}>
    {!inline && <label>Name<input required maxLength={160} value={name} onChange={event => { setName(event.target.value); if (!folder && icon === 'folder') setIcon(suggestedFolderIcon(event.target.value)); if (!coverChosen) setPreset(defaultCover({ name: event.target.value } as ReadingFolder)) }} placeholder="A subject, a project, an idea…" /></label>}
    <label>Inside<select value={parent} onChange={event => setParent(event.target.value)}><option value="">Library · top level</option>{folders.filter(entry => !entry.deletedAt && (!folder || canMoveFolder(folders, folder.id, entry.id))).map(entry => <option key={entry.id} value={entry.id}>{folderTrail(folders, entry.id).map(item => item.name).join(' / ')}</option>)}</select></label>
    {!inline && <div className="hierarchy-page-composer"><span>Page text <small>Optional</small></span><CrmRichText label="Page text" value={description} onChange={setDescription} disabled={!writer || busy} /></div>}
    <details className="hierarchy-options" open={inline || undefined}><summary>Page type</summary>    <div className="hierarchy-form-pair"><label>Page type<select value={kind} onChange={event => setKind(event.target.value as typeof kind)}>{FOLDER_KINDS.map(kind => <option key={kind} value={kind}>{kind[0].toUpperCase() + kind.slice(1)}</option>)}</select></label><label>Custom type label<input value={typeLabel} maxLength={80} onChange={event => setTypeLabel(event.target.value)} placeholder="Chapter, collection, question…" /></label></div>
</details>
    {!inline && <details className="hierarchy-options"><summary>Icon &amp; cover</summary>
    <fieldset className="hierarchy-icon-picker"><legend>Icon</legend><FolderEmoji disabled={busy} choose={value=>{setIcon(value);setIconAsset(null)}}/><div>{FOLDER_ICONS.map(value => { const Icon = icons[value]; return <button type="button" key={value} aria-label={`${value} icon`} aria-pressed={icon === value && !iconAssetId} onClick={() => { setIcon(value); setIconAsset(null) }}><Icon size={22} /></button> })}</div><label>Or upload an icon picture<input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" disabled={busy} onChange={event => { void upload(event.target.files?.[0], 'icon'); event.target.value = '' }} /></label></fieldset>
    <fieldset className="hierarchy-cover-picker"><legend>Cover</legend><div>{Object.entries(COVER_PRESETS).map(([value, url]) => <button type="button" key={value} aria-label={`${value} cover`} aria-pressed={coverPreset === value && !coverAssetId} onClick={() => { setPreset(value as keyof typeof COVER_PRESETS); setCoverAsset(null); setCoverChosen(true) }}>{url ? <img src={url} alt="" loading="lazy" width={160} height={54} /> : <Image size={20} />}<span>{value === 'none' ? 'No cover' : value}</span></button>)}</div><label>Upload your own cover<input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" disabled={busy} onChange={event => { void upload(event.target.files?.[0], 'cover'); event.target.value = '' }} /></label>{(cover.url || COVER_PRESETS[coverPreset]) && <><img width={1600} height={240} className="hierarchy-cover-preview" src={cover.url || COVER_PRESETS[coverPreset]} alt="Cover position preview" style={{ objectPosition: `center ${position}%` }} /><label>Cover position · {position}%<input type="range" min="0" max="100" value={position} onChange={event => setPosition(Number(event.target.value))} /></label></>}</fieldset>
    </details>}
    {!inline && <p className="hierarchy-form-note">Every page can contain more pages and files, whatever its type. Your original files stay intact.</p>}
    {removing && <p role="status">This permanently deletes the page. Its files and nested pages will move to {folders.find(entry => entry.id === folder?.parentId)?.name ?? 'My library'}.</p>}
    {error && <p role="alert" className="knowledge-error">{error}</p>}
    <footer>{!folder && <button type="button" className="knowledge-button hierarchy-start-note" disabled={!writer || busy} onClick={() => void startWriting()}><NotePencil size={16} />Start a note instead</button>}{folder && <button type="button" className="knowledge-button" disabled={!writer || busy} onClick={() => {
      if (!removing) { setRemoving(true); return }
      setBusy(true); setError(''); void deleteFolder(folder.id).then(() => { location.hash = folderHref(folder.parentId); onClose() }).catch(cause => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setBusy(false))
    }}>{removing ? 'Confirm removal; keep contents' : 'Remove page, keep contents'}</button>}<button type="button" className="knowledge-button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="knowledge-button is-primary" disabled={!writer || busy || !name.trim()}>{busy ? 'Saving…' : folder ? 'Save changes' : 'Create page'}</button></footer>
  </form>
  return inline ? form : <ReadingDialog title={folder ? 'Customize page' : 'Create a page'} onClose={()=>{if(!busy)onClose()}}>{form}</ReadingDialog>
}
export function FolderPageHeader({ folder, materials, fileCount }: { folder: ReadingFolder; materials: FolderMaterial[]; fileCount: number }) {
  const editor = useRef<{ focus: () => void } | null>(null)
  const photoInput = useRef<HTMLInputElement>(null)
  const search = async (query: string) => materials
    .filter(item => (item.title + ' ' + item.detail).toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => Number(b.folderId === folder.id) - Number(a.folderId === folder.id))
    .slice(0, 12).map(item => ({ label: item.title, href: item.href, kind: item.kind }))

  const writer = useRepoStatus(state => state.writer)
  const folders = useReading(state => state.folders)
  const [editing, setEditing] = useState(false), [createError, setCreateError] = useState('')
  const cover = useWritingAssetUrl(folder.coverAssetId ?? null)
  const image = cover.url || COVER_PRESETS[folder.coverPreset ?? defaultCover(folder)]
  const [panel,setPanel]=useState<'emoji'|'cover'|null>(null), [saving,setSaving]=useState(false)
  const [title,setTitle]=useState<string|null>(null), [description,setDescription]=useState<string|null>(null)
  async function save(patch:Parameters<typeof updateFolder>[1]) {
    setSaving(true);setCreateError('')
    try {await updateFolder(folder.id,patch);return true}
    catch(e){setCreateError(e instanceof Error?e.message:String(e));return false}
    finally {setSaving(false)}
  }
  async function saveDescription() {
    if (!writer || saving || description === null) return
    if (await save({description})) setDescription(null)
  }
  async function photo(file:File|undefined, key:'iconAssetId'|'coverAssetId') {
    if (!file) return
    const generation=getWorldGeneration(),store=getStore()
    setSaving(true)
    try {const id=await uploadWritingBackground(file,{store,generation});if(getWorldGeneration()===generation && getStore()===store && await save({[key]:id})) setPanel(null)}
    catch(e){setCreateError(e instanceof Error?e.message:String(e))}finally{setSaving(false)}
  }
  return <section className="hierarchy-page-header" aria-label={`${folder.name} page`}>
    <nav className="hierarchy-breadcrumbs" aria-label="Folder breadcrumbs"><a href="#/library">Library</a>{folderTrail(folders, folder.id).map(entry => <span key={entry.id}><CaretRight size={12} /><a href={folderHref(entry.id)} aria-current={entry.id === folder.id ? 'page' : undefined}>{entry.name}</a></span>)}</nav>
    <div className={image?"hierarchy-cover":"folder-no-cover"}>{image && <img width={1600} height={240} src={image} alt="" style={{ objectPosition: `center ${folder.coverPosition ?? 50}%` }} />}<button type="button" className="knowledge-button" disabled={!writer} onClick={() => setPanel(panel==='cover'?null:'cover')} aria-expanded={panel==='cover'}><Image size={15} />{image?'Change cover':'Add cover'}</button></div>
    <div className="hierarchy-page-identity"><button className="hierarchy-page-symbol" aria-label="Choose page emoji" title="Choose emoji or photo" disabled={!writer} aria-expanded={panel==='emoji'} onClick={()=>setPanel('emoji')}><FolderIcon folder={folder} size={38} /><small>⌄</small></button><div><h2><span aria-hidden="true">{folder.name}</span><input aria-label="Page name" value={title ?? folder.name} disabled={!writer} maxLength={160} onFocus={e=>e.target.select()} onChange={e=>setTitle(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){setTitle(null);e.preventDefault()}}} onBlur={async()=>{if(title===null || title===folder.name){setTitle(null);return}if(await save({name:title}))setTitle(null)}}/></h2><p>{folder.typeLabel || folder.kind || 'Folder'} · {fileCount} {fileCount === 1 ? 'file' : 'files'}</p></div><div className="hierarchy-page-actions"><button className="knowledge-button" disabled={!writer} onClick={() => {setEditing(!editing);setPanel(null)}} aria-label="Page options" title="Page options" aria-expanded={editing}><GearSix size={16} /><span>Page options</span></button></div></div>
    {panel && <ReadingDialog title={panel === 'emoji' ? 'Choose an icon' : 'Choose a cover'} onClose={() => setPanel(null)}>
      <div className="folder-inline-tools">
      {panel==='emoji'?<FolderEmoji disabled={saving} choose={async icon=>{if(await save({icon,iconAssetId:null}))setPanel(null)}}/>:<><div className="folder-cover-choices">{Object.entries(COVER_PRESETS).map(([name,url])=><button disabled={saving} key={name} onClick={()=>void save({coverPreset:name as keyof typeof COVER_PRESETS,coverAssetId:null})}>{url && <img src={url} alt=""/>}{name}</button>)}</div><label>Cover position<input type="range" min="0" max="100" key={folder.coverAssetId || folder.coverPreset} defaultValue={folder.coverPosition ?? 50} onPointerUp={e=>void save({coverPosition:Number(e.currentTarget.value)})} onKeyUp={e=>void save({coverPosition:Number(e.currentTarget.value)})}/></label></>}
      {createError && <p role="alert" className="knowledge-error">{createError}</p>}
      <footer>
        <input ref={photoInput} hidden type="file" accept="image/*" disabled={saving} onChange={e=>void photo(e.target.files?.[0],panel==='emoji'?'iconAssetId':'coverAssetId')}/>
        <button className="knowledge-button" disabled={saving} onClick={()=>photoInput.current?.click()}><Image size={16}/>Upload photo</button>
        <button className="knowledge-button is-primary" type="button" onClick={()=>setPanel(null)}>Done</button>
      </footer></div>
    </ReadingDialog>}
    {folder.linkedTopicId && <div className="hierarchy-concept-links"><a className="knowledge-button" href={`#/topics?topic=${encodeURIComponent(folder.linkedTopicId)}`}><Brain size={16} />Open linked concept</a><a className="knowledge-button" href={`#/graph?topic=${encodeURIComponent(folder.linkedTopicId)}`}>See connections</a><p>Notes filed here also connect to this topic.</p></div>}
    {description === null ? <div className="folder-overview">
      {folder.description && <Markdown source={folder.description} className="hierarchy-page-text"/>}
      {writer && <button type="button" className="folder-description" aria-label="Edit page text" onClick={() => {
        setDescription(folder.description ?? '')
        requestAnimationFrame(() => editor.current?.focus())
      }}><NotePencil size={16}/>{folder.description ? 'Edit description' : 'Add a description or @mention a file'}</button>}
    </div> : <div className="hierarchy-page-composer">
      <CrmRichText label="Page text" focusRef={editor} librarySearch={search} value={description} onChange={setDescription} disabled={!writer || saving} onSubmit={() => void saveDescription()}/>
      <footer onMouseDown={event => { if (event.target instanceof HTMLButtonElement) event.preventDefault() }}><small>Type @ to link a reading or note.</small>
        <button className="knowledge-button" type="button" disabled={saving} onClick={()=>setDescription(null)}>Cancel</button>
        <button className="knowledge-button is-primary" type="button" disabled={!writer || saving} onClick={() => void saveDescription()}>{saving ? 'Saving…' : 'Save text'}</button>
      </footer></div>}
    {cover.error && <p role="alert" className="knowledge-error">{cover.error} Choose another cover above.</p>}
    {editing && <FolderEditor inline key={folder.id} folder={folder} onClose={() => setEditing(false)} />}
    {createError && <p role="alert" className="knowledge-error">{createError}</p>}
  </section>
}
