import type { RetrievalEngine } from '../knowledge/types.ts'

export const WORKSPACE_SECTIONS = ['today', 'inbox', 'todos', 'write', 'search', 'library', 'bookshelf', 'quotes', 'people', 'profiles', 'maps', 'graph', 'topics', 'knowledge', 'review', 'sources','vocabulary','applications'] as const
export type WorkspaceSection = typeof WORKSPACE_SECTIONS[number]

export interface WorkspaceContext {
  retrievalEngine: RetrievalEngine
  query: string
  sourceIds: string[]
  selectedRecordId: string | null
  selectedPassageId: string | null
  selectedSourceId: string | null
  returnHash: string
  exploreContext: { recordId: string; sourceIds: string[]; passageId: string | null } | null
  lastSection: WorkspaceSection
  readerPositions: Record<string, number>
  draft: string
  editorHandoffs: Partial<Record<'draft' | 'quickCaptureDraft', { id: string; text: string }>>
  /** Kept separately so older panel and Today drafts can both be resumed. */
  quickCaptureDraft: string
  role: 'all' | 'human' | 'assistant' | 'third-party' | 'unknown'
  sourceKind: string
  authoredAfter: string
  authoredBefore: string
}

export const QUICK_CAPTURE_DRAFT_LIMIT = 128 * 1024
export function initialWorkspaceContext(): WorkspaceContext {
  return {
    retrievalEngine: 'local',
    query: '',
    sourceIds: [],
    selectedRecordId: null,
    selectedPassageId: null,
    selectedSourceId: null,
    returnHash: '#/today',
    exploreContext: null,
    lastSection: 'today',
    readerPositions: {},
    draft: '',
    quickCaptureDraft: '',
    editorHandoffs: {},
    role: 'all',
    sourceKind: 'all',
    authoredAfter: '',
    authoredBefore: '',
  }
}

export function validateWorkspaceContext(value: unknown): WorkspaceContext {
  const base = initialWorkspaceContext()
  if (!value || typeof value !== 'object') return base
  const v = value as Partial<WorkspaceContext>
  const explore = v.exploreContext
  return {
    ...base,
    retrievalEngine: ['local', 'qmd-lexical', 'qmd-hybrid'].includes(String(v.retrievalEngine)) ? v.retrievalEngine! : 'local',
    query: typeof v.query === 'string' ? v.query.slice(0, 2000) : '',
    sourceIds: Array.isArray(v.sourceIds) ? v.sourceIds.filter((x): x is string => typeof x === 'string').slice(0, 1000) : [],
    selectedRecordId: typeof v.selectedRecordId === 'string' ? v.selectedRecordId : null,
    selectedPassageId: typeof v.selectedPassageId === 'string' ? v.selectedPassageId : null,
    selectedSourceId: typeof v.selectedSourceId === 'string' ? v.selectedSourceId : null,
    returnHash: typeof v.returnHash === 'string' && WORKSPACE_SECTIONS.some((section) => v.returnHash?.split('?')[0] === `#/${section}`) ? v.returnHash : base.returnHash,
    exploreContext: explore && typeof explore.recordId === 'string' ? {
      recordId: explore.recordId, passageId: typeof explore.passageId === 'string' ? explore.passageId : null,
      sourceIds: Array.isArray(explore.sourceIds) ? explore.sourceIds.filter((id): id is string => typeof id === 'string').slice(0, 1000) : [],
    } : null,
    lastSection: WORKSPACE_SECTIONS.includes(v.lastSection as WorkspaceSection) ? v.lastSection as WorkspaceSection : 'today',
    readerPositions: v.readerPositions && typeof v.readerPositions === 'object' ? Object.fromEntries(Object.entries(v.readerPositions).filter(([, n]) => typeof n === 'number' && Number.isFinite(n) && n >= 0).slice(-80)) : {},
    draft: typeof v.draft === 'string' ? v.draft : '',
    editorHandoffs: Object.fromEntries((['draft', 'quickCaptureDraft'] as const).flatMap(key => {
      const entry = v.editorHandoffs?.[key]
      return entry && typeof entry.id === 'string' && typeof entry.text === 'string' ? [[key, { id: entry.id, text: entry.text }]] : []
    })),
    quickCaptureDraft: typeof v.quickCaptureDraft === 'string' ? v.quickCaptureDraft.slice(0, QUICK_CAPTURE_DRAFT_LIMIT) : '',
    role: ['all', 'human', 'assistant', 'third-party', 'unknown'].includes(v.role ?? '') ? v.role! : 'all',
    sourceKind: ['all', 'thought', 'document', 'chatgpt', 'claude', 'obsidian', 'legacy', 'conversation'].includes(v.sourceKind ?? '') ? v.sourceKind! : 'all',
    authoredAfter: typeof v.authoredAfter === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.authoredAfter) ? v.authoredAfter : '',
    authoredBefore: typeof v.authoredBefore === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.authoredBefore) ? v.authoredBefore : '',
  }
}
