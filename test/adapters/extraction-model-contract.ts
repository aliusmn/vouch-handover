import { describe, expect, it } from 'vitest';
import type { ExtractionInput, ExtractionModel } from '../../src/services/extraction-model.js';
import { makeEntry } from '../fixtures/builders.js';

export const API_KEY = 'test-key-that-must-stay-secret';
const LOG_TEXT = 'Private log text of Sam Example.';

type Fetch = typeof globalThis.fetch;

// How one provider writes the same few answers.
export interface ProviderDialect {
  create: (fetch: Fetch) => ExtractionModel;
  answer: (text: string) => object;
  cutOff: (text: string) => object;
  refusal: () => object;
}

const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export const inputWith = (changes: Partial<ExtractionInput> = {}): ExtractionInput => ({
  entries: [makeEntry({ text: LOG_TEXT })],
  corrections: [],
  signal: new AbortController().signal,
  ...changes,
});

// Every provider must pass exactly these tests.
export function describeExtractionModel(name: string, dialect: ProviderDialect): void {
  const setUp = (respond: () => Response | Promise<Response>) => {
    const requests: { url: string; body: string; signal: AbortSignal | null | undefined }[] = [];
    const model = dialect.create((url, init) => {
      const address = url instanceof Request ? url.url : String(url);
      requests.push({ url: address, body: init?.body as string, signal: init?.signal });
      return Promise.resolve(respond());
    });
    return { model, requests };
  };

  const errorFrom = async (respond: () => Response | Promise<Response>) => {
    const { model, requests } = setUp(respond);
    const error: unknown = await model.extract(inputWith()).catch((reason: unknown) => reason);
    if (!(error instanceof Error)) throw new Error('Expected the call to fail');
    return { error, requests };
  };

  describe(`${name} extraction model`, () => {
    it('returns the JSON as it came, even with the wrong shape, because the service checks it', async () => {
      for (const output of [{ entries: [], links: [] }, { allClear: true }]) {
        const { model } = setUp(() => json(dialect.answer(JSON.stringify(output))));

        expect(await model.extract(inputWith())).toEqual(output);
      }
    });

    it('sends the log text once, and never puts the key in the address or body', async () => {
      const { model, requests } = setUp(() => json(dialect.answer('{}')));
      await model.extract(inputWith());

      expect(requests).toHaveLength(1);
      expect(requests[0]?.body.split(LOG_TEXT)).toHaveLength(2);
      expect(`${requests[0]?.url ?? ''}${requests[0]?.body ?? ''}`).not.toContain(API_KEY);
    });

    describe('fails, with one request only', () => {
      const failures: [string, () => Response | Promise<Response>][] = [
        ['a refusal', () => json(dialect.refusal())],
        ['an answer that was cut off, even if it is valid JSON', () => json(dialect.cutOff('{"entries":[],"links":[]}'))],
        ['text that is not JSON', () => json(dialect.answer(`All clear! ${LOG_TEXT}`))],
        ['an empty answer', () => json(dialect.answer(''))],
        ['too many requests', () => json({ error: { message: `${LOG_TEXT} ${API_KEY}` } }, 429)],
        ['a server error', () => json({ error: { message: `${LOG_TEXT} ${API_KEY}` } }, 500)],
        ['a wrong key', () => json({ error: { message: `${LOG_TEXT} ${API_KEY}` } }, 401)],
        ['a lost connection', () => Promise.reject(new TypeError(`fetch failed ${API_KEY}`))],
      ];

      it.each(failures)('for %s, without showing the key or log text', async (_name, respond) => {
        const { error, requests } = await errorFrom(respond);
        const everything = `${error.message} ${error.stack ?? ''} ${JSON.stringify(error)} ${String(error.cause)}`;

        expect(requests).toHaveLength(1);
        expect(everything).not.toContain(API_KEY);
        expect(everything).not.toContain(LOG_TEXT);
      });

      it('and names the status, which helps to find the cause', async () => {
        const { error } = await errorFrom(() => json({ error: { message: 'x' } }, 429));

        expect(error.message).toContain('429');
      });
    });

    it('stops the request when the caller gives up', async () => {
      const controller = new AbortController();
      const { model, requests } = setUp(() => new Promise<never>(() => undefined));
      const pending = model.extract(inputWith({ signal: controller.signal })).catch(() => 'stopped');
      await new Promise((resolve) => setTimeout(resolve, 10));
      controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(requests[0]?.signal?.aborted).toBe(true);
      void pending;
    });
  });
}
