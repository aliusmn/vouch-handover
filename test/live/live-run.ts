import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { createExtractionModel } from '../../src/adapters/create-extraction-model.js';
import { loadConfig } from '../../src/config.js';
import type { HandoverRequest } from '../../src/schemas/handover-request.js';
import type { HandoverItem } from '../../src/schemas/handover-response.js';
import { generateHandover, type GeneratedHandover } from '../../src/services/generate-handover.js';
import type { ExpectedItem } from '../fixtures/expected-handovers.js';

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
}
export interface LiveRun {
  morningDate: string;
  seconds: number;
  // The raw answer is kept, so a difference can be explained without paying for another call.
  calls: { seconds: number; status: number; usage: Usage; answer: unknown }[];
  result: GeneratedHandover | null;
  error: string | null;
}

// LIVE_EFFORT=low asks the model to think less.
const EFFORT = process.env.LIVE_EFFORT === 'low' ? 'low' : 'medium';
const { llm, limits } = loadConfig(process.env);

// Calls the service directly, so there is no cache in between.
export async function runOnce(request: HandoverRequest): Promise<LiveRun> {
  const calls: LiveRun['calls'] = [];
  const started = Date.now();
  const model = createExtractionModel(llm, {
    effort: EFFORT,
    fetch: async (url, init) => {
      const callStarted = Date.now();
      const response = await fetch(url, init);
      const body = (await response.clone().json()) as { usage?: Usage };
      calls.push({
        seconds: (Date.now() - callStarted) / 1000,
        status: response.status,
        usage: body.usage ?? {},
        answer: body,
      });
      return response;
    },
  });
  const outcome = await generateHandover(request, {
    model,
    timeoutMs: limits.modelTimeoutMs,
  }).then(
    (result) => ({ result, error: null }),
    (error: unknown) => ({ result: null, error: String(error) }),
  );
  return { morningDate: request.morningDate, seconds: (Date.now() - started) / 1000, calls, ...outcome };
}

export const keyOf = ({ refs, state, priority }: Pick<HandoverItem, 'refs' | 'state' | 'priority'>) =>
  `${refs.join('+')} ${state} ${priority}`;

export function reportRuns(all: LiveRun[]): void {
  const file = join(mkdtempSync(join(tmpdir(), 'handover-live-')), 'runs.json');
  writeFileSync(file, JSON.stringify(all, null, 2));
  console.log(`${llm.provider} ${llm.model}, effort ${EFFORT}. Full results: ${file}`);
  console.table(
    all.map(({ morningDate, seconds, calls, result, error }) => ({
      morning: morningDate,
      seconds: Math.round(seconds),
      calls: calls.map((call) => `${String(call.status)} in ${String(Math.round(call.seconds))}s`).join(', '),
      tokensIn: calls.reduce((sum, { usage }) => sum + (usage.input_tokens ?? 0), 0),
      tokensOut: calls.reduce((sum, { usage }) => sum + (usage.output_tokens ?? 0), 0),
      needsReview: result?.handover.items.filter(({ flags }) => flags.some(({ code }) => code === 'needs_review')).length,
      error,
    })),
  );
}

export function expectItem(items: HandoverItem[], wanted: ExpectedItem): void {
  const found = items.find((item) => keyOf(item) === keyOf(wanted));
  const sameEvidence = items
    .filter((item) => item.refs.some((ref) => wanted.refs.includes(ref)))
    .map(keyOf);

  expect(found && keyOf(found), `items with some of this evidence: ${sameEvidence.join(' | ')}`).toBe(keyOf(wanted));
  expect(found?.flags.map(({ code }) => code)).toEqual(expect.arrayContaining(wanted.flags));
}

export function expectNothingElseOpen(items: HandoverItem[], expected: ExpectedItem[]): void {
  const wanted = new Set(expected.map(keyOf));
  const others = items.filter((item) => item.priority !== 'fyi' && !wanted.has(keyOf(item)));

  expect(others.map(keyOf)).toEqual([]);
}
