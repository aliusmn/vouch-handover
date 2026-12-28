import Anthropic, { APIError } from '@anthropic-ai/sdk';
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

export class AnthropicExtractionModel implements ExtractionModel {
  readonly #client: Anthropic;
  readonly #options: ProviderOptions;

  constructor(options: ProviderOptions) {
    this.#client = new Anthropic(clientOptions(options));
    this.#options = options;
  }

  async extract({ entries, corrections, signal }: ExtractionInput): Promise<unknown> {
    const { system, user } = buildExtractionPrompt(entries, corrections);
    const message = await this.#send(system, user, signal);

    // Anything else means that the answer is missing or incomplete.
    if (message.stop_reason !== 'end_turn') {
      throw new ModelCallError(
        `Anthropic stopped early: ${message.stop_reason ?? 'no reason given'}`,
      );
    }
    return parseAnswer(
      message.content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
    );
  }

  async #send(system: string, user: string, signal: AbortSignal): Promise<Anthropic.Message> {
    const { model, effort = 'medium' } = this.#options;
    try {
      return await this.#client.messages.create(
        {
          model,
          max_tokens: MAX_OUTPUT_TOKENS,
          system,
          messages: [{ role: 'user', content: user }],
          output_config: { effort, format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
        },
        { signal },
      );
    } catch (error) {
      throw toCallError('Anthropic', error instanceof APIError ? error.status : null);
    }
  }
}
