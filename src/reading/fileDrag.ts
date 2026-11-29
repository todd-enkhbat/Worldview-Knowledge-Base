import { arrangeLibraryFiles, bulkUpdateReadingItems, updateFolder, useReading } from './store.ts'
import { useRepoStatus } from '../data/repo.ts'
export const LIBRARY_DRAG = 'application/x-worldview-library'
export type LibraryDrag = { kind: 'file' | 'folder'; id: string }
export function readLibraryDrag(transfer: DataTransfer): LibraryDrag | null {
  try { const value = JSON.parse(transfer.getData(LIBRARY_DRAG)); return value && ['file', 'folder'].includes(value.kind) && typeof value.id === 'string' && value.id.length > 0 && value.id.length <= 1000 ? { kind: value.kind, id: value.id } : null } catch { return null }
}
export function writeLibraryDrag(transfer: DataTransfer, value: LibraryDrag) { transfer.setData(LIBRARY_DRAG, JSON.stringify(value)); transfer.effectAllowed = 'move' }
export async function dropLibraryFile(transfer: DataTransfer, folderId: string | null, beforeId?: string, siblings: string[] = []) {
  if (!useRepoStatus.getState().writer) throw new Error('Open the writer window to move files.')
  const value = readLibraryDrag(transfer)
  if (!value) return
  if (value.kind === 'folder') { await updateFolder(value.id, { parentId: folderId }); return }
  if (!beforeId) { await bulkUpdateReadingItems([value.id], { folderId }); return }
  const ordered = [...new Set(siblings.filter(id => id !== value.id))], index = ordered.indexOf(beforeId)
  if (index < 0) throw new Error('Refresh this folder before arranging files.')
  ordered.splice(index, 0, value.id)
  await arrangeLibraryFiles(value.id, folderId, ordered)
}
export function libraryOrder(id: string) { return useReading.getState().items.find(item => item.sourceId === id)?.order ?? Number.MAX_SAFE_INTEGER }
