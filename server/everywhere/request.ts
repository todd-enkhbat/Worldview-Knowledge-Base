import { z } from 'zod'

export const request = z
  .object({
    op: z.enum([
      'capture',
      'save_conversation',
      'log_interaction',
      'get_capture_status',
      'request_approval',
      'get_inbox',
      'answer_clarification',
      'search_memory',
      'search_people',
      'get_context',
      'get_recent_activity',
      'read_record',
      'get_project_context',
      'get_person_context',
      'resolve_identity',
      'find_connections',
      'get_timeline',
      'suggest_followups',
      'find_introductions',
      'propose_update',
    ]),
    args: z
      .object({
        id: z.string().optional(),
        query: z.string().optional(),
        text: z.string().optional(),
        context: z.string().optional(),
        revision: z.int().optional(),
        missingOriginal: z.boolean().optional(),
        target: z.string().optional(),
      })
      .strict(),
  })
  .strict()
