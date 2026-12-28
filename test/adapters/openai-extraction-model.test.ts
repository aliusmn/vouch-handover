import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildExtractionPrompt } from '../../src/adapters/extraction-prompt.js';
import { OpenAiExtractionModel } from '../../src/adapters/openai-extraction-model.js';
import { extractionSchema } from '../../src/schemas/extraction.js';
import { API_KEY, describeExtractionModel, inputWith } from './extraction-model-contract.js';

const response = (status: string, content: object[], details: object | null = null) => ({
  id: 'resp_1',
  object: 'response',
  model: 'some-model',
  status,
  incomplete_details: details,
  output: [
    { type: 'reasoning', id: 'rs_1', summary: [] },
    { type: 'message', id: 'msg_1', role: 'assistant', status, content },
  ],
  usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
});
const text = (value: string) => ({ type: 'output_text', text: value, annotations: [] });
const create = (fetch: typeof globalThis.fetch, effort?: 'low') =>
  new OpenAiExtractionModel({ apiKey: API_KEY, model: 'some-model', fetch, ...(effort ? { effort } : {}) });

describeExtractionModel('OpenAI', {
  create,
  answer: (value) => response('completed', [text(value)]),
  cutOff: (value) => response('incomplete', [text(value)], { reason: 'max_output_tokens' }),
  refusal: () => response('completed', [{ type: 'refusal', refusal: 'I cannot help with that.' }]),
});

describe('the request to OpenAI', () => {
  const bodyOf = async (effort?: 'low') => {
    const bodies: unknown[] = [];
    await create((_url, init) => {
      bodies.push(JSON.parse(init?.body as string));
      return Promise.resolve(Response.json(response('completed', [text('{}')])));
    }, effort).extract(inputWith());
    return bodies;
  };

  it('has the prompt and the strict schema, and asks OpenAI not to store the logs', async () => {
    const { entries, corrections } = inputWith();
    const { system, user } = buildExtractionPrompt(entries, corrections);
    const schema: Record<string, unknown> = { ...z.toJSONSchema(extractionSchema) };
    delete schema.$schema;

    expect(await bodyOf()).toEqual([
      {
        model: 'some-model',
        max_output_tokens: 32_000,
        instructions: system,
        input: user,
        store: false,
        text: { format: { type: 'json_schema', name: 'extraction', strict: true, schema } },
      },
    ]);
  });

  it('sets the effort only when asked, because not every model accepts it', async () => {
    expect(await bodyOf('low')).toMatchObject([{ reasoning: { effort: 'low' } }]);
  });
});
