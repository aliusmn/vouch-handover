import type { Config } from '../config.js';
import type { ExtractionModel } from '../services/extraction-model.js';
import type { ModelInfo } from '../services/handover-log.js';
import { AnthropicExtractionModel } from './anthropic-extraction-model.js';
import { PROMPT_VERSION } from './extraction-prompt.js';
import { OpenAiExtractionModel } from './openai-extraction-model.js';
import type { ProviderOptions } from './provider-call.js';

const PROVIDERS = {
  anthropic: AnthropicExtractionModel,
  openai: OpenAiExtractionModel,
} satisfies Record<
  Config['llm']['provider'],
  new (options: ProviderOptions) => ExtractionModel
>;

// The overrides are for the live check, which compares effort levels and measures each call.
export function createExtractionModel(
  { provider, model, apiKey }: Config['llm'],
  overrides: Pick<ProviderOptions, 'effort' | 'fetch'> = {},
): ExtractionModel {
  return new PROVIDERS[provider]({ model, apiKey, ...overrides });
}

export function describeModel({ provider, model }: Config['llm']): ModelInfo {
  return { provider, model, promptVersion: PROMPT_VERSION };
}
