import { expect, it } from 'vitest';
import { AnthropicExtractionModel } from '../../src/adapters/anthropic-extraction-model.js';
import { createExtractionModel, identifyModel } from '../../src/adapters/create-extraction-model.js';
import { buildExtractionPrompt } from '../../src/adapters/extraction-prompt.js';

it('creates the model of the configured provider', () => {
  const model = createExtractionModel({ provider: 'anthropic', model: 'some-model', apiKey: 'k' });

  expect(model).toBeInstanceOf(AnthropicExtractionModel);
});

it('identifies provider, model and prompt, but never the key', () => {
  const identity = identifyModel({ provider: 'anthropic', model: 'some-model', apiKey: 'secret' });

  expect(identity).toBe(`anthropic/some-model/${buildExtractionPrompt([], []).version}`);
});
