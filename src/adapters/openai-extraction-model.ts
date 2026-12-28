import OpenAI, { APIError } from 'openai';
import { ModelCallError } from '../services/errors.js';
import type { ExtractionInput, ExtractionModel } from '../services/extraction-model.js';
import { buildExtractionPrompt } from './extraction-prompt.js';
import {
  clientOptions,
  MAX_OUTPUT_TOKENS,
  OUTPUT_SCHEMA,
  parseAnswer,
  toCallError,
  type ProviderOptions,
} from './provider-call.js';

export class OpenAiExtractionModel implements ExtractionModel {
  readonly #client: OpenAI;
  readonly #options: ProviderOptions;

  constructor(options: ProviderOptions) {
    this.#client = new OpenAI(clientOptions(options));
    this.#options = options;
  }

  async extract({ entries, corrections, signal }: ExtractionInput): Promise<unknown> {
    const { system, user } = buildExtractionPrompt(entries, corrections);
    const response = await this.#send(system, user, signal);

    // Anything else means that the answer is missing or incomplete.
    if (response.status !== 'completed') {
      throw new ModelCallError(`OpenAI stopped early: ${response.status ?? 'no reason given'}`);
    }
    const parts = response.output.flatMap((item) => (item.type === 'message' ? item.content : []));
    if (parts.some(({ type }) => type === 'refusal')) {
      throw new ModelCallError('OpenAI refused to answer');
    }
    return parseAnswer(
      parts.map((part) => (part.type === 'output_text' ? part.text : '')).join(''),
    );
  }

  async #send(
    system: string,
    user: string,
    signal: AbortSignal,
  ): Promise<OpenAI.Responses.Response> {
    const { model, effort } = this.#options;
    try {
      return await this.#client.responses.create(
        {
          model,
          max_output_tokens: MAX_OUTPUT_TOKENS,
          instructions: system,
          input: user,
          // Otherwise OpenAI keeps the answer, which contains guest names, for weeks.
          store: false,
          text: {
            format: { type: 'json_schema', name: 'extraction', strict: true, schema: OUTPUT_SCHEMA },
          },
          // Not every model accepts an effort, so it is sent only when asked for.
          ...(effort ? { reasoning: { effort } } : {}),
        },
        { signal },
      );
    } catch (error) {
      throw toCallError('OpenAI', error instanceof APIError ? error.status : null);
    }
  }
}
