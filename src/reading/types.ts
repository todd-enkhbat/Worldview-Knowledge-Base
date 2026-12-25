export const READING_KV = 'reading.v1'
export type ReadingStatus = 'unread' | 'reading' | 'read'
export type HighlightColor = 'yellow' | 'blue' | 'rose'
export interface ReadingFolder {
  id: string; name: string; parentId: string | null; createdAt: number; deletedAt?: number | null
  kind?: 'folder' | 'section' | 'concept' | 'note'; typeLabel?: string; description?: string
  icon?: string; iconAssetId?: string | null; coverAssetId?: string | null
  coverPreset?: 'earth' | 'library' | 'forest' | 'architecture' | 'sky' | 'none'; coverPosition?: number
  linkedTopicId?: string
}
export interface ReadingItem {
  sourceId: string
  folderId: string | null
  status: ReadingStatus
  progress: number
  lastOpenedAt: number | null
  readAt: number | null
  /** Reader scroll offset in pixels. */
  position: number
  favorite: boolean
  researchDraftIds?: string[]
  topicIds: string[]
  order?: number
  activeReadMs?: number
  libraryVisible?: boolean
  following?: boolean
}
export interface ReadingHighlight {
  topicId?: string
  id: string; sourceId: string; versionId: string; start: number; end: number; quote: string
  prefix: string; suffix: string; note: string; color: HighlightColor; createdAt: number; updatedAt: number
}
export interface ReadingNote { content?: import('../writing/types.ts').WritingNode; format?: 'markdown'; id: string; sourceId: string; text: string; createdAt: number; updatedAt: number }
export interface ReadingPdfHighlight {
  id: string; sourceId: string; versionId: string; page: number; quote: string; prefix?: string; suffix?: string
  rects: { x: number; y: number; width: number; height: number }[]
  note: string; color: HighlightColor; createdAt: number; updatedAt: number
}
export interface ReadingSavedView {
  id: string; name: string; query: string; filter: string; folderId: string | null; topic: string
  view: 'grid' | 'list'; sort: 'modified' | 'opened' | 'title' | 'manual'; createdAt: number
}
export interface NoteMention { start:number; end:number; name:string; targetId?:string; crmId?:string }
export interface ProfileAttachment { assetId:string; name:string; mime:string; bytes:number }
export const eras = ['Ancient', 'Medieval', 'Early modern', 'Modern', 'Contemporary'] as const
export type ProfileEra = typeof eras[number]
export type ProfileFacts = {
  /** null explicitly declines automatic pairing. */
  crmId?: string | null
  role?: string
  era?: ProfileEra | 'Unknown'
  life?: 'Living' | 'Deceased' | 'Unknown'
}
export interface ReadingTopic { profile?: ProfileFacts; previousIds?:string[]; wikidataId?:string; publicDescription?:string; profileNotes?: {id:string; body:string; attachments?: ProfileAttachment[]; mentions?: NoteMention[]}[]; connections?: {id:string; targetId:string; body:string}[]; portrait?: string; portraitSource?: string; portraitPage?: string; skipPortraitLookup?: boolean; thinker?: true; id: string; name: string; createdAt: number; aliases?: string[]; updatedAt?: number }
export interface ReadingEndpoint { kind: 'source' | 'topic'; id: string }
export type ReadingRelation = 'related' | 'supports' | 'contradicts' | 'builds-on'
export interface ReadingConnection { id: string; from: ReadingEndpoint; to: ReadingEndpoint; relation: ReadingRelation; createdAt: number }
export interface ReadingSnapshot {
  schemaVersion: 1; revision: number
  folders: ReadingFolder[]; items: ReadingItem[]; highlights: ReadingHighlight[]; notes: ReadingNote[]
  profileTags?: { key:string; tags:string[] }[]
  topics: ReadingTopic[]; connections: ReadingConnection[]
  pdfHighlights?: ReadingPdfHighlight[]
  savedViews?: ReadingSavedView[]
}
export type ReadingItemPatch = Partial<Omit<ReadingItem, 'sourceId'>>
export type HighlightInput = Pick<ReadingHighlight, 'sourceId' | 'versionId' | 'start' | 'end' | 'quote'> & Partial<Pick<ReadingHighlight, 'prefix' | 'suffix' | 'note' | 'color'>>
