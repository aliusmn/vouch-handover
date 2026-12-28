import type { Config } from '../config.js';
import type { ExtractionModel } from '../services/extraction-model.js';
import type { ModelInfo } from '../services/handover-log.js';
import { AnthropicExtractionModel, type AnthropicOptions } from './anthropic-extraction-model.js';
import { PROMPT_VERSION } from './extraction-prompt.js';

// The overrides are for the live check, which compares effort levels and measures each call.
export function createExtractionModel(
  { model, apiKey }: Config['llm'],
  overrides: Pick<AnthropicOptions, 'effort' | 'fetch'> = {},
): ExtractionModel {
  return new AnthropicExtractionModel({ model, apiKey, ...overrides });
}

export function describeModel({ provider, model }: Config['llm']): ModelInfo {
  return { provider, model, promptVersion: PROMPT_VERSION };
}
