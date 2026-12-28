import { describe, expect, it } from 'vitest';
import type { Extraction } from '../../src/schemas/extraction.js';
import type { HandoverRequest } from '../../src/schemas/handover-request.js';
import { ModelFailedError } from '../../src/services/errors.js';
import type { ExtractionInput } from '../../src/services/extraction-model.js';
import { generateHandover } from '../../src/services/generate-handover.js';
import { HandoverCache } from '../../src/services/handover-cache.js';
import { FakeExtractionModel, fails } from '../fakes/fake-extraction-model.js';
import { makeReport } from '../fixtures/builders.js';

const request = (changes: Partial<HandoverRequest> = {}): HandoverRequest => ({
  hotel: { id: 'h1', name: 'Test Hotel', timezone: '+08:00' },
  events: [
    {
      id: 'e1', timestamp: '2026-03-10T23:30:00+08:00', type: 'note', room: '101', guest: null,
      description: 'Tap dripping in 101.', status: 'pending',
    },
  ],
  proseText: '',
  morningDate: '2026-03-11',
  ...changes,
});
const good = ({ entries }: ExtractionInput): Extraction => ({
  entries: entries.map(({ id }) => ({ entryId: id, reports: [makeReport()] })), links: [],
});
const badSummary = ({ entries }: ExtractionInput): Extraction => ({
  entries: entries.map(({ id }) => ({ entryId: id, reports: [makeReport({ summary: 'Peter owes 999.' })] })), links: [],
});

const createCache = (maxResults = 10, modelIdentity = 'provider/model/prompt') =>
  new HandoverCache({ maxResults, modelIdentity });
const generate = (from: HandoverRequest, model: FakeExtractionModel, cache?: HandoverCache) =>
  generateHandover(from, { model, timeoutMs: 1000, ...(cache ? { cache } : {}) });

describe('generateHandover with a cache', () => {
  it('answers a repeated request without asking the model again', async () => {
    const cache = createCache();
    const model = new FakeExtractionModel(good);
    const first = await generate(request(), model, cache);
    const second = await generate(request(), model, cache);

    expect(model.calls).toHaveLength(1);
    expect(first.cacheHit).toBe(false);
    expect(second).toEqual({ ...first, cacheHit: true });
  });

  it('asks the model every time without a cache', async () => {
    const model = new FakeExtractionModel(good, good);
    await generate(request(), model);

    expect((await generate(request(), model)).cacheHit).toBe(false);
    expect(model.calls).toHaveLength(2);
  });

  it.each<[string, Partial<HandoverRequest>]>([
    ['another hotel with the same logs', { hotel: { id: 'h2', name: 'Test Hotel', timezone: '+08:00' } }],
    ['another timezone', { hotel: { id: 'h1', name: 'Test Hotel', timezone: '+07:00' } }],
    ['another morning', { morningDate: '2026-03-12' }],
    ['other prose', { proseText: '## Night of 10 March\n- Tap dripping in 101.' }],
    ['another status', { events: request().events.map((event) => ({ ...event, status: 'resolved' })) }],
    ['another room', { events: request().events.map((event) => ({ ...event, room: '102' })) }],
  ])('never gives the result to %s', async (_name, changes) => {
    const cache = createCache();
    const model = new FakeExtractionModel(good, good, good);
    await generate(request(), model, cache);

    expect((await generate(request(changes), model, cache)).cacheHit).toBe(false);
  });

  it('never gives a result of another model or prompt', () => {
    const cached = createCache(10, 'provider/model/prompt-1');
    const key = cached.keyFor(request());

    expect(createCache(10, 'provider/model/prompt-1').keyFor(request())).toBe(key);
    expect(createCache(10, 'provider/model/prompt-2').keyFor(request())).not.toBe(key);
    expect(createCache(10, 'provider/other/prompt-1').keyFor(request())).not.toBe(key);
  });

  it('does not keep a result that needs review, so the next request can do better', async () => {
    const cache = createCache();
    const model = new FakeExtractionModel(badSummary, badSummary, good);
    const first = await generate(request(), model, cache);
    const second = await generate(request(), model, cache);

    expect(first.handover.items[0]?.flags.map(({ code }) => code)).toContain('needs_review');
    expect(second).toMatchObject({ cacheHit: false, handover: { items: [{ flags: [] }] } });
    expect(model.calls).toHaveLength(3);
  });

  it('does not keep an error', async () => {
    const cache = createCache();
    const model = new FakeExtractionModel(fails, fails, good);

    await expect(generate(request(), model, cache)).rejects.toBeInstanceOf(ModelFailedError);
    expect((await generate(request(), model, cache)).handover.items).toHaveLength(1);
  });

  describe('when the same request arrives while the first is still running', () => {
    it('asks the model once and answers both', async () => {
      const cache = createCache();
      const model = new FakeExtractionModel(good);
      const [first, second] = await Promise.all([
        generate(request(), model, cache),
        generate(request(), model, cache),
      ]);

      expect(model.calls).toHaveLength(1);
      expect(second.handover).toEqual(first.handover);
      expect([first.cacheHit, second.cacheHit]).toEqual([false, true]);
    });

    it('gives both the error if it fails', async () => {
      const cache = createCache();
      const model = new FakeExtractionModel(fails, fails);
      const outcomes = await Promise.allSettled([
        generate(request(), model, cache),
        generate(request(), model, cache),
      ]);

      expect(outcomes.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
      expect(model.calls).toHaveLength(2);
    });
  });

  it('drops the result that was not used for the longest time when it is full', async () => {
    const cache = createCache(2);
    const model = new FakeExtractionModel(good, good, good, good);
    const hit = async (hotelId: string) =>
      (await generate(request({ hotel: { id: hotelId, name: 'x', timezone: '+08:00' } }), model, cache)).cacheHit;

    expect([await hit('a'), await hit('b')]).toEqual([false, false]);
    expect(await hit('a')).toBe(true);
    expect(await hit('c')).toBe(false);
    expect(await hit('a')).toBe(true);
    expect(await hit('b')).toBe(false);
  });
});
