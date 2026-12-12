import { createHash } from 'node:crypto'
import { z } from 'zod'

const files = 'https://www.googleapis.com/drive/v3/files'
const title = 'Worldview ChatGPT Inbox.txt'
export const mailboxHeader = 'Worldview Private Inbox'
export const mailboxTemplate =
  mailboxHeader +
  '\n\nThis private file connects your personal Worldview plugin to the Mac. Keep it unshared. Requests and receipts appear as comment threads. Your Mac processes them while Worldview runs. Review drafts in Inbox before filing. To pause the connection, move this file to Trash or disconnect Google Drive in Worldview.\n'
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const identifier = z.string().regex(/^[\w-][\w.-]{0,255}$/)
const who = z.object({ me: z.boolean().optional() })
const reply = z.object({
  id: identifier,
  author: who,
  content: z.string().optional(),
  createdTime: z.string(),
  deleted: z.boolean().optional(),
})
const thread = reply.extend({ resolved: z.boolean().optional(), replies: z.array(reply).optional() })
export type DriveThread = z.infer<typeof thread>
type Fetch = (url: string, init?: RequestInit) => Promise<Response>
const assertPrivate = (ok: boolean) => {
  if (!ok) throw Error('Reconnect the original, private Worldview inbox.')
}
export function privateInbox(fetch: Fetch, current: () => void, account: string) {
  async function verify(id: string) {
    identifier.parse(id)
    const fields = 'id,name,shared,ownedByMe,trashed,mimeType,owners(emailAddress),sha256Checksum'
    const f = await (await fetch(files + '/' + id + '?fields=' + fields)).json()
    current()
    assertPrivate(
      f.id === id &&
        f.name === title &&
        f.mimeType === 'text/plain' &&
        f.shared === false &&
        f.ownedByMe === true &&
        f.trashed === false &&
        f.sha256Checksum === sha(mailboxTemplate) &&
        f.owners?.length === 1 &&
        sha(
          String(f.owners[0].emailAddress ?? '')
            .trim()
            .toLowerCase(),
        ) === account,
    )
  }
  return {
    verify,
    async threads(id: string) {
      await verify(id)
      const result: DriveThread[] = []
      const fields = 'id,author(me),content,createdTime,deleted'
      const query = new URLSearchParams({
        fields: 'nextPageToken,comments(' + fields + ',resolved,replies(' + fields + '))',
        pageSize: '100',
        includeDeleted: 'false',
      })
      for (let page = 0; page < 20; page++) {
        const data = await (await fetch(files + '/' + id + '/comments?' + query)).json()
        current()
        result.push(...z.array(thread).parse(data.comments ?? []))
        if (!data.nextPageToken) return result
        query.set('pageToken', String(data.nextPageToken))
      }
      throw Error('The private inbox is full.')
    },
    async respond(id: string, comment: string, content: string) {
      identifier.parse(comment)
      await verify(id)
      await fetch(files + '/' + id + '/comments/' + comment + '/replies?fields=id', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content }),
      })
      current()
    },
  }
}
