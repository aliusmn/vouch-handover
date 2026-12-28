import type { Config } from '../config.js';
import type { ExtractionModel } from '../services/extraction-model.js';
import { AnthropicExtractionModel, type AnthropicOptions } from './anthropic-extraction-model.js';

// The overrides are for the live check, which compares effort levels and measures each call.
export function createExtractionModel(
  { model, apiKey }: Config['llm'],
  overrides: Pick<AnthropicOptions, 'effort' | 'fetch'> = {},
): ExtractionModel {
  return new AnthropicExtractionModel({ model, apiKey, ...overrides });
}
