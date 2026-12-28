import Anthropic, { APIError } from '@anthropic-ai/sdk';
import { z } from 'zod';
import { extractionSchema } from '../schemas/extraction.js';
import { ModelCallError } from '../services/errors.js';
import type { ExtractionInput, ExtractionModel } from '../services/extraction-model.js';
import { buildExtractionPrompt } from './extraction-prompt.js';

// Room for thinking and the answer. The sample needs about a third of it.
const MAX_OUTPUT_TOKENS = 32_000;
// Only a backstop: the service stops the call much earlier through the signal.
const CLIENT_TIMEOUT_MS = 15 * 60 * 1000;

const SCHEMA: Record<string, unknown> = Object.fromEntries(
  // Names the JSON Schema version, which the provider does not need.
  Object.entries(z.toJSONSchema(extractionSchema)).filter(([key]) => key !== '$schema'),
);

export interface AnthropicOptions {
  apiKey: string;
  model: string;
  effort?: 'low' | 'medium' | 'high';
  fetch?: typeof globalThis.fetch;
}

export class AnthropicExtractionModel implements ExtractionModel {
  readonly #client: Anthropic;
  readonly #model: string;
  readonly #effort: NonNullable<AnthropicOptions['effort']>;

  constructor({ apiKey, model, effort = 'medium', fetch }: AnthropicOptions) {
    this.#client = new Anthropic({
      apiKey,
      // The service decides about retries, so that they share one time limit.
      maxRetries: 0,
      timeout: CLIENT_TIMEOUT_MS,
      // The SDK could otherwise write requests, with log text, to the console.
      logLevel: 'off',
      ...(fetch ? { fetch } : {}),
    });
    this.#model = model;
    this.#effort = effort;
  }

  async extract({ entries, corrections, signal }: ExtractionInput): Promise<unknown> {
    const { system, user } = buildExtractionPrompt(entries, corrections);
    const message = await this.#send(system, user, signal);

    // Anything else means that the answer is missing or incomplete.
    if (message.stop_reason !== 'end_turn') {
      throw new ModelCallError(`Anthropic stopped early: ${message.stop_reason ?? 'no reason given'}`);
    }
    return parseJson(
      message.content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
    );
  }

  async #send(system: string, user: string, signal: AbortSignal): Promise<Anthropic.Message> {
    try {
      return await this.#client.messages.create(
        {
          model: this.#model,
          max_tokens: MAX_OUTPUT_TOKENS,
          system,
          messages: [{ role: 'user', content: user }],
          output_config: { effort: this.#effort, format: { type: 'json_schema', schema: SCHEMA } },
        },
        { signal },
      );
    } catch (error) {
      // The original error is left out on purpose: it can repeat the key or log text.
      const status: unknown = error instanceof APIError ? error.status : null;
      throw new ModelCallError(
        typeof status === 'number'
          ? `Anthropic answered with status ${String(status)}`
          : 'Anthropic could not be reached',
      );
    }
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // The parser's own message quotes the text.
    throw new ModelCallError('The answer is not valid JSON');
  }
}
