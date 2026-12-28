import { z } from 'zod';
import { formatPath } from './format-path.js';

// What the model may return: facts with exact quotes, never a state or a priority.
// Every field is required, with null for "none", because structured outputs work best that way.

const dateExpressionSchema = z.strictObject({
  kind: z.enum(['relative_day', 'weekday', 'calendar', 'nights', 'clock']),
  value: z.string(),
});

const factSchema = z.strictObject({
  kind: z.enum([
    'active_safety_risk',
    'declined_help',
    'legal_duty',
    'deadline_hours',
    'essential_locked',
    'departure',
    'scheduled',
    'check_in',
    'deposit',
    'refund',
    'invoice',
    'stay_record',
    'tool_instruction',
    'unidentified_guest',
  ]),
  quote: z.string(),
  date: dateExpressionSchema.nullable(),
  value: z.string().nullable(),
});

// The model writes fields in this order, so it quotes the evidence before it judges or summarises.
const reportSchema = z.strictObject({
  outcomeQuote: z.string(),
  outcome: z.enum(['open', 'resolved', 'routine_done', 'information', 'assumed_resolved']),
  rooms: z.array(z.string()),
  location: z.string().nullable(),
  equipment: z.string().nullable(),
  facts: z.array(factSchema),
  summary: z.string(),
  action: z.string().nullable(),
});

const linkSchema = z.strictObject({
  fromEntryId: z.string(),
  // Positions in `reports`. Structured outputs allow no range here, so links are checked later.
  fromReport: z.number(),
  toEntryId: z.string(),
  toReport: z.number(),
});

export const extractionSchema = z.strictObject({
  entries: z.array(z.strictObject({ entryId: z.string(), reports: z.array(reportSchema) })),
  links: z.array(linkSchema),
});

export type DateExpression = z.infer<typeof dateExpressionSchema>;
export type Fact = z.infer<typeof factSchema>;
export type ExtractedReport = z.infer<typeof reportSchema>;
export type Extraction = z.infer<typeof extractionSchema>;

export type ParsedExtraction = { ok: true; value: Extraction } | { ok: false; reason: string };

export function parseExtraction(output: unknown): ParsedExtraction {
  const result = extractionSchema.safeParse(output);
  if (result.success) return { ok: true, value: result.data };

  // Zod's own messages can repeat model text, and the reason goes to the logs.
  const reason = result.error.issues
    .slice(0, 5)
    .map(({ path, code }) => `${formatPath(path) || 'output'}: ${code}`)
    .join('; ');
  return { ok: false, reason };
}
