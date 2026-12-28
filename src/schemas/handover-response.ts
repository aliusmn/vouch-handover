import { z } from 'zod';

const stateSchema = z.enum(['still_open', 'newly_resolved', 'new_tonight', 'resolved_earlier']);

const prioritySchema = z.enum(['act', 'pending', 'fyi']);

const flagSchema = z.strictObject({
  code: z.enum([
    'reopened',
    'contradiction',
    'incomplete',
    'ambiguous_date',
    'date_unknown',
    'outcome_unknown',
    'not_confirmed',
    'possibly_related',
    'suspicious_content',
    'needs_review',
  ]),
  message: z.string(),
});

const itemSchema = z.strictObject({
  text: z.string(),
  priority: prioritySchema,
  state: stateSchema,
  refs: z.array(z.string()).min(1),
  action: z.string().optional(),
  flags: z.array(flagSchema),
  lastUpdated: z.string().nullable(),
});

const sourceSchema = z.strictObject({
  // Copied from the input by code, word for word.
  text: z.string(),
  room: z.string().nullable(),
  guest: z.string().nullable(),
  // Hotel time, ready to show. Null when the entry could not be dated.
  loggedAt: z.string().nullable(),
  // As it was logged. Null for prose.
  status: z.string().nullable(),
});

export const handoverResponseSchema = z.strictObject({
  morningDate: z.string(),
  items: z.array(itemSchema),
  sources: z.record(z.string(), sourceSchema),
  // Text with nothing to report, such as greetings.
  otherText: z.array(z.strictObject({ id: z.string(), text: z.string() })),
  warnings: z.array(z.string()),
});

export type State = z.infer<typeof stateSchema>;
export type Priority = z.infer<typeof prioritySchema>;
export type Flag = z.infer<typeof flagSchema>;
export type HandoverItem = z.infer<typeof itemSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type HandoverResponse = z.infer<typeof handoverResponseSchema>;
