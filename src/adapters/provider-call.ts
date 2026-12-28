import { z } from 'zod';
import { extractionSchema } from '../schemas/extraction.js';
import { ModelCallError } from '../services/errors.js';

// What every provider adapter needs, so that they all behave the same.

export interface ProviderOptions {
  apiKey: string;
  model: string;
  effort?: 'low' | 'medium' | 'high';
  fetch?: typeof globalThis.fetch;
}

// Room for thinking and the answer. The sample needs about a third of it.
export const MAX_OUTPUT_TOKENS = 32_000;

export const OUTPUT_SCHEMA: Record<string, unknown> = Object.fromEntries(
  // Names the JSON Schema version, which no provider needs.
  Object.entries(z.toJSONSchema(extractionSchema)).filter(([key]) => key !== '$schema'),
);

export function clientOptions({ apiKey, fetch }: ProviderOptions) {
  return {
    apiKey,
    // The service decides about retries, so that they share one time limit.
    maxRetries: 0,
    // Only a backstop: the service stops the call much earlier through the signal.
    timeout: 15 * 60 * 1000,
    // An SDK could otherwise write requests, with log text, to the console.
    logLevel: 'off' as const,
    ...(fetch ? { fetch } : {}),
  };
}

// The original error is left out on purpose: it can repeat the key or log text.
export function toCallError(provider: string, status: unknown): ModelCallError {
  return new ModelCallError(
    typeof status === 'number'
      ? `${provider} answered with status ${String(status)}`
      : `${provider} could not be reached`,
  );
}

export function parseAnswer(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // The parser's own message quotes the text.
    throw new ModelCallError('The answer is not valid JSON');
  }
}
