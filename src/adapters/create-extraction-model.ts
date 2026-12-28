import type { Config } from '../config.js';
import type { ExtractionModel } from '../services/extraction-model.js';
import { AnthropicExtractionModel } from './anthropic-extraction-model.js';

export function createExtractionModel({ model, apiKey }: Config['llm']): ExtractionModel {
  return new AnthropicExtractionModel({ model, apiKey });
}
