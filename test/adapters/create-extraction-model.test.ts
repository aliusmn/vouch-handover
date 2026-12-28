import { expect, it } from 'vitest';
import { AnthropicExtractionModel } from '../../src/adapters/anthropic-extraction-model.js';
import { createExtractionModel } from '../../src/adapters/create-extraction-model.js';

it('creates the model of the configured provider', () => {
  const model = createExtractionModel({ provider: 'anthropic', model: 'some-model', apiKey: 'k' });

  expect(model).toBeInstanceOf(AnthropicExtractionModel);
});
