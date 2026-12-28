import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AnthropicExtractionModel } from '../../src/adapters/anthropic-extraction-model.js';
import { buildExtractionPrompt } from '../../src/adapters/extraction-prompt.js';
import { extractionSchema } from '../../src/schemas/extraction.js';
import { API_KEY, describeExtractionModel, inputWith } from './extraction-model-contract.js';

const message = (text: string | null, stopReason: string) => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'some-model',
  content: text === null ? [] : [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text }],
  stop_reason: stopReason,
  usage: { input_tokens: 1, output_tokens: 1 },
});
const create = (fetch: typeof globalThis.fetch) =>
  new AnthropicExtractionModel({ apiKey: API_KEY, model: 'some-model', fetch });

describeExtractionModel('Anthropic', {
  create,
  answer: (text) => message(text, 'end_turn'),
  cutOff: (text) => message(text, 'max_tokens'),
  refusal: () => message(null, 'refusal'),
});

describe('the request to Anthropic', () => {
  it('has the prompt, the schema and an explicit effort, but no tools or sampling settings', async () => {
    const bodies: Record<string, unknown>[] = [];
    const input = inputWith();
    await create((_url, init) => {
      bodies.push(JSON.parse(init?.body as string) as Record<string, unknown>);
      return Promise.resolve(Response.json(message('{}', 'end_turn')));
    }).extract(input);

    const { system, user } = buildExtractionPrompt(input.entries, input.corrections);
    const schema: Record<string, unknown> = { ...z.toJSONSchema(extractionSchema) };
    delete schema.$schema;
    expect(bodies).toEqual([
      {
        model: 'some-model',
        max_tokens: 32_000,
        system,
        messages: [{ role: 'user', content: user }],
        output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
      },
    ]);
  });
});
