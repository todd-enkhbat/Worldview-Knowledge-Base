export interface ReaderRecord {
  record: Record<string, unknown>
  people?: { id: string; avatarAssetId?: string | null }[]
  connections?: { id: string; name: string; logoAssetId?: string | null }[]
  [key: string]: unknown
}
export function mountOrganizationEditor(host: HTMLElement, options: {
  searchMentions?: (query: string, signal?: AbortSignal) => Promise<{label: string; href: string; kind: string}[]>
  actionHost?: HTMLElement | null
  request: (fields: Record<string, unknown>) => Promise<ReaderRecord>
  personLink: (id: string) => void
  companyLink: (id: string) => void
  onChange: (model: ReaderRecord) => void
  entityType?: 'person' | 'company'
}): () => void
