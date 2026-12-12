import { z } from 'zod'

export const INBOX_KEY = 'captureInbox.v1'
export const maxCaptureBytes = 64 * 1024 * 1024
const uuid = z.uuid().transform((value) => value.toLowerCase())
const noteText = z.string().max(500_000)
const media = z.enum([
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/heif',
  'image/webp',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/webm',
  'audio/aiff',
  'audio/flac',
  'application/pdf',
])
export const uploadSchema = z
  .object({
    id: uuid,
    createdAt: z.int().positive().max(8640000000000000),
    text: noteText,
    context: z.string().max(4000),
    files: z
      .array(
        z.object({
          name: z.string().min(1).max(300),
          mime: media,
          data: z
            .string()
            .min(1)
            .max(Math.ceil(maxCaptureBytes / 3) * 4),
          hash: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .optional(),
        }),
      )
      .max(30),
  })
  .refine((x) => x.files.length || x.text.trim(), 'Write a note or add media.')

const fields = z.object({
  title: z.string().trim().max(200),
  body: noteText,
  summary: z.string().max(4000),
  topics: z.array(z.string().trim().max(120)).max(40),
  selected: z.array(z.string().max(500)).max(200),
  remember: z.array(z.string().max(500)).max(100),
})
export const decisionSchema = z.object({
  action: z.enum(['save', 'approve', 'retry']),
  id: uuid,
  revision: z.int().nonnegative(),
  fields: fields.optional(),
})
const suggestion = z.object({
  id: z.string(),
  kind: z.enum(['person', 'company', 'project', 'note', 'task', 'contact']),
  target: z.string(),
  name: z.string(),
  reason: z.string(),
  mention: z.string(),
  group: z.string(),
})
const original = z
  .object({
    name: z.string(),
    mime: media,
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.int().nonnegative(),
    blobId: z.string(),
  })
  .refine((x) => x.blobId === 'capture-' + x.hash)
export const captureSchema = z.object({
  id: uuid,
  revision: z.int().nonnegative(),
  createdAt: z.int(),
  text: noteText,
  context: z.string(),
  files: z.array(original),
  raw: z.string(),
  status: z.enum(['processing', 'failed', 'review', 'filed']),
  fields,
  suggestions: z.array(suggestion),
  dates: z.array(z.string()),
  urls: z.array(z.string()),
  error: z.string().optional(),
  sourceId: z.string().optional(),
  mobile: z.boolean(),
  prior: z.array(fields).optional(),
  clarifications: z.array(z.string().max(4000)).max(20).optional(),
  submission: z
    .object({
      agent: z.string(),
      requestId: z.string(),
      fingerprint: z.string(),
      kind: z.string(),
      missingOriginal: z.boolean(),
      target: z.string().optional(),
    })
    .optional(),
})
export const inboxSchema = z.object({
  schemaVersion: z.literal(1),
  revision: z.int().nonnegative(),
  entries: z.array(captureSchema),
  preferences: z.array(z.object({ mention: z.string(), project: z.string(), person: z.string(), name: z.string() })),
})
export type Inbox = z.infer<typeof inboxSchema>
export type Capture = z.infer<typeof captureSchema>
export type Suggestion = z.infer<typeof suggestion>
export type Fields = z.infer<typeof fields>
export type Decision = z.infer<typeof decisionSchema>
export type Upload = z.infer<typeof uploadSchema>
export type InboxView = Inbox & {
  shared: string[]
  channel: string
  syncError: string
  cloud: boolean
  budget: number
  spent: number
}
export function selectSuggestion(fields: Fields, options: Suggestion[], item: Suggestion, on: boolean): Fields {
  const removed = new Set(
    options.filter((x) => x.id === item.id || (on && item.group && x.group === item.group)).map((x) => x.id),
  )
  const selected = fields.selected.filter((id) => !removed.has(id))
  if (on) selected.push(item.id)
  return { ...fields, selected, remember: fields.remember.filter((id) => selected.includes(id)) }
}
