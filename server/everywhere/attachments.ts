import { z } from 'zod'
import { maxCaptureBytes } from '../../src/capture/inbox.ts'
import { definitions, type Principal } from './model.ts'

// ChatGPT supplies short-lived file references instead of embedding the bytes in the prompt.
const chatFile = z.object({
  download_url: z.string().max(16384),
  file_id: z.string().min(1).max(256),
  mime_type: z.string().optional(),
  file_name: z.string().min(1).max(300).optional(),
})
export function remoteTools(p: Principal) {
  return definitions(p).map((t) =>
    t.name !== 'capture_attachment'
      ? t
      : {
          ...t,
          description:
            'Submit supplied originals to Inbox for review. Use attachments for ChatGPT files, or files for inline base64. Put any transcript in text and instructions in context.',
          _meta: { 'openai/fileParams': ['attachments'] },
          inputSchema: {
            ...t.inputSchema,
            properties: {
              ...t.inputSchema.properties,
              attachments: {
                type: 'array',
                maxItems: 30,
                items: {
                  type: 'object',
                  properties: {
                    download_url: { type: 'string' },
                    file_id: { type: 'string' },
                    mime_type: { type: 'string' },
                    file_name: { type: 'string' },
                  },
                  required: ['download_url', 'file_id'],
                  additionalProperties: false,
                },
              },
            },
          },
        },
  )
}
export async function resolveFiles(args: Record<string, unknown>, download: typeof fetch = fetch) {
  if (args.attachments === undefined) return args
  const attachments = z.array(chatFile).min(1).max(30).parse(args.attachments)
  if (Array.isArray(args.files) && args.files.length) throw Error('Choose one transfer format.')
  const files = []
  let total = 0
  for (const file of attachments) {
    const url = new URL(file.download_url)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !(url.hostname === 'files.oaiusercontent.com' || url.hostname.endsWith('.oaiusercontent.com'))
    )
      throw Error('Attachment host unavailable. Use the private upload page.')
    const response = await download(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(60000) })
    if (!response.ok || !response.body) throw Error('Attachment expired. Reattach or use the private upload page.')
    const chunks: Buffer[] = []
    for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
      total += part.length
      if (total > maxCaptureBytes) throw Error('Use 64 MiB or less per capture.')
      chunks.push(Buffer.from(part))
    }
    const mime = (file.mime_type || response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    files.push({
      name: file.file_name ?? 'Attachment ' + (files.length + 1),
      mime,
      data: Buffer.concat(chunks).toString('base64'),
    })
  }
  const result = { ...args, files, missingOriginal: false }
  delete (result as Record<string, unknown>).attachments
  return result
}
