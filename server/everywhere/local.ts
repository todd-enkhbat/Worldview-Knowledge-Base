import type { CaptureInbox } from '../captureInbox.ts'
import type { MemoryClient } from '../memoryAccess.ts'
import { definitions, submission, captureTools } from './model.ts'
const principal = { id: '', name: '', scopes: ['capture' as const] }
export const localTools = definitions(principal).filter((t) => t.name !== 'propose_update')
export function localCapture(
  inbox: CaptureInbox | undefined,
  client: Pick<MemoryClient, 'id' | 'name' | 'worldId' | 'allowInbox'>,
  name: string,
  args: Record<string, unknown>,
) {
  if (!inbox || client.worldId !== 'local' || !client.allowInbox || !localTools.some((t) => t.name === name))
    throw Error('Inbox access required.')
  const own = inbox.snapshot().entries.filter((i) => i.submission?.agent === client.id)
  let item = own.find((i) => i.id === args.id)
  if (captureTools.includes(name)) {
    const { input, meta } = submission(name, args, { ...principal, id: client.id, name: client.name })
    item = own.find((i) => i.submission?.requestId === meta.requestId)
    if (item && item.submission?.fingerprint !== meta.fingerprint)
      throw Error('Request ID already used for different content.')
    if (!item) {
      inbox.receive(input, false, meta)
      item = inbox.snapshot().entries.find((i) => i.id === input.id)
    }
  }
  if (!item) throw Error('Draft unavailable.')
  return {
    id: item.id,
    revision: item.revision,
    phase: item.status,
    missingOriginal: item.submission?.missingOriginal,
    review: 'Open the Inbox in Worldview on the Mac.',
  }
}
