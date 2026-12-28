import { expect, it } from 'vitest';
import { AnthropicExtractionModel } from '../../src/adapters/anthropic-extraction-model.js';
import { createExtractionModel, describeModel } from '../../src/adapters/create-extraction-model.js';
import { OpenAiExtractionModel } from '../../src/adapters/openai-extraction-model.js';
import { buildExtractionPrompt } from '../../src/adapters/extraction-prompt.js';

it('creates the model of the configured provider', () => {
  const model = createExtractionModel({ provider: 'anthropic', model: 'some-model', apiKey: 'k' });

  expect(model).toBeInstanceOf(AnthropicExtractionModel);
});

it('creates the OpenAI model when that is configured', () => {
  const model = createExtractionModel({ provider: 'openai', model: 'some-model', apiKey: 'k' });

  expect(model).toBeInstanceOf(OpenAiExtractionModel);
});

it('describes provider, model and prompt, but never the key', () => {
  const description = describeModel({ provider: 'anthropic', model: 'some-model', apiKey: 'secret' });

  expect(description).toEqual({
    provider: 'anthropic',
    model: 'some-model',
    promptVersion: buildExtractionPrompt([], []).version,
  });
});
