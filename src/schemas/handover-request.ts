import { z } from 'zod';

const UTC_OFFSET = /^[+-]([01]\d|2[0-3]):[0-5]\d$/;

const nullableString = z
  .string({
    // Returning undefined for a missing field leaves it to describeIssue.
    error: ({ input }) => (input === undefined ? undefined : 'must be of type string or null'),
  })
  .nullable();

const hotelSchema = z.object({
  id: z.string().min(1, 'must not be empty'),
  name: z.string(),
  timezone: z.string().regex(UTC_OFFSET, 'must be a UTC offset such as +08:00'),
});

const eventSchema = z.object({
  id: z.string().min(1, 'must not be empty'),
  timestamp: z.iso.datetime({ offset: true }),
  type: z.string(),
  room: nullableString,
  guest: nullableString,
  description: z.string(),
  status: z.string(),
});

const eventsSchema = z.array(eventSchema).superRefine((events, context) => {
  const seenIds = new Set<string>();
  events.forEach(({ id }, index) => {
    if (seenIds.has(id)) {
      context.addIssue({
        code: 'custom',
        path: [index, 'id'],
        message: `is a duplicate of an earlier event ID: "${id}"`,
      });
    }
    seenIds.add(id);
  });
});

const handoverRequestSchema = z.object({
  hotel: hotelSchema,
  events: eventsSchema,
  proseText: z.string(),
  morningDate: z.iso.date(),
});

export type HandoverRequest = z.infer<typeof handoverRequestSchema>;

export type ParsedHandoverRequest =
  | { ok: true; value: HandoverRequest }
  | { ok: false; message: string };

export function parseHandoverRequest(input: unknown): ParsedHandoverRequest {
  const result = handoverRequestSchema.safeParse(input, { error: describeIssue });
  if (result.success) return { ok: true, value: result.data };

  const [firstIssue] = result.error.issues;
  if (!firstIssue || firstIssue.path.length === 0) {
    return { ok: false, message: 'The request body must be a JSON object.' };
  }
  return { ok: false, message: `${formatPath(firstIssue.path)} ${firstIssue.message}.` };
}

function describeIssue(issue: z.core.$ZodRawIssue): string | undefined {
  if (issue.input === undefined) return 'is required';
  if (issue.code === 'invalid_type') return `must be of type ${issue.expected}`;
  if (issue.code === 'invalid_format' && issue.format === 'date') {
    return 'must be a real date written as YYYY-MM-DD';
  }
  if (issue.code === 'invalid_format' && issue.format === 'datetime') {
    return 'must be a real date and time with an offset, such as 2026-01-31T23:30:00+08:00';
  }
  return undefined;
}

function formatPath(path: PropertyKey[]): string {
  return path
    .map((part) => (typeof part === 'number' ? `[${String(part)}]` : `.${String(part)}`))
    .join('')
    .slice(1);
}
