import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import type { Extraction } from '../../src/schemas/extraction.js';
import { ModelCallError } from '../../src/services/errors.js';
import type { ExtractionInput } from '../../src/services/extraction-model.js';
import { HandoverCache } from '../../src/services/handover-cache.js';
import { FakeExtractionModel, neverAnswers } from '../fakes/fake-extraction-model.js';
import { assembleSample } from '../fixtures/assemble.js';
import { sampleExtraction } from '../fixtures/sample-extraction.js';
import { sampleRequest } from '../fixtures/sample-request.js';

type Line = Record<string, unknown>;
type Answer = (input: ExtractionInput) => unknown;

const request = sampleRequest('2026-05-30');
const good: Answer = ({ entries }) => sampleExtraction(entries.map(({ id }) => id));
const change =
  (entryId: string, changes: object): Answer =>
  (input) => {
    const { entries, links } = good(input) as Extraction;
    return {
      entries: entries.map((entry) =>
        entry.entryId === entryId
          ? { ...entry, reports: entry.reports.map((report) => ({ ...report, ...changes })) }
          : entry,
      ),
      links,
    };
  };
const providerDown = () => {
  throw new ModelCallError('Provider answered with status 429');
};
const leakyBug = () => {
  throw new Error('SECRET key and guest text');
};

let app: FastifyInstance;
let lines: Line[];

afterEach(async () => {
  await app.close();
});

const start = (...answers: Answer[]) => {
  lines = [];
  app = buildApp({
    logger: { stream: { write: (line: string) => lines.push(JSON.parse(line) as Line) } },
    handover: {
      model: new FakeExtractionModel(...answers),
      modelInfo: { provider: 'some-provider', model: 'some-model', promptVersion: 'abc123' },
      limits: { maxRequestBytes: 1024 * 1024, modelTimeoutMs: 100, requestsPerMinute: 10 },
      cache: new HandoverCache({ maxResults: 10, modelIdentity: 'test' }),
    },
  });
};
const post = (payload: object = request) => app.inject({ method: 'POST', url: '/handover', payload });
const lineWith = (message: string) => lines.filter(({ msg }) => msg === message).at(-1);
const duration = expect.any(Number) as number;

describe('the log of a handover', () => {
  it('says which hotel, which night, which model, and how the entries were counted', async () => {
    start(good);
    await post();

    expect(lineWith('handover generated')).toMatchObject({
      level: 30,
      reqId: expect.stringMatching(/\S/) as string,
      hotelId: 'lumen-sg',
      morningDate: '2026-05-30',
      provider: 'some-provider',
      model: 'some-model',
      cacheHit: false,
      durationMs: duration,
      counts: { received: 37, droppedAfterCutoff: 0, undated: 0, failedValidation: 0 },
      failures: [],
      modelCalls: [{ purpose: 'first', result: 'ok', durationMs: duration }],
    });
  });

  it('says which version of the instructions was used', async () => {
    start(good);
    await post();

    expect(lineWith('handover generated')).toMatchObject({ promptVersion: 'abc123' });
  });

  it('is not buried under health checks, which only appear when they fail', async () => {
    start();
    await app.inject({ method: 'GET', url: '/health' });

    expect(lines).toEqual([]);
  });

  it('explains every item: refs, state, priority, flags and the rule that decided', async () => {
    start(good);
    await post();

    expect(lineWith('handover generated')?.items).toEqual(assembleSample('2026-05-30').decisions);
  });

  it('shows a cache hit, with no model call', async () => {
    start(good);
    await post();
    await post();

    expect(lineWith('handover generated')).toMatchObject({ cacheHit: true, modelCalls: [] });
  });

  it('shows what was corrected and why', async () => {
    start(change('evt_0023', { outcomeQuote: 'invented' }), good);
    await post();

    expect(lineWith('handover generated')).toMatchObject({
      failures: [],
      modelCalls: [
        { purpose: 'first', result: 'ok' },
        { purpose: 'correction', result: 'ok', corrections: [{ entryId: 'evt_0023', reason: 'quote_not_found' }] },
      ],
    });
  });

  it('shows why an entry still needs review, and that the correction call failed', async () => {
    start(change('evt_0023', { outcomeQuote: 'invented' }), providerDown);
    await post();

    expect(lineWith('handover generated')).toMatchObject({
      counts: { failedValidation: 1 },
      failures: [{ entryId: 'evt_0023', reason: 'quote_not_found' }],
      modelCalls: [
        { purpose: 'first', result: 'ok' },
        { purpose: 'correction', result: 'failed', detail: 'Provider answered with status 429' },
      ],
    });
  });
});

describe('the log of a failure', () => {
  it('names hotel, night, reason and every model call', async () => {
    start(providerDown, () => ({ entries: 'none' }));
    const response = await post();

    expect(response.statusCode).toBe(502);
    expect(lineWith('handover failed')).toMatchObject({
      level: 40,
      hotelId: 'lumen-sg',
      morningDate: '2026-05-30',
      provider: 'some-provider',
      model: 'some-model',
      durationMs: duration,
      code: 'model_failed',
      modelCalls: [
        { purpose: 'first', result: 'failed', detail: 'Provider answered with status 429' },
        { purpose: 'retry', result: 'wrong_shape', detail: expect.stringContaining('entries') as string },
      ],
    });
  });

  it('shows a timeout', async () => {
    start(neverAnswers);
    await post();

    expect(lineWith('handover failed')).toMatchObject({
      code: 'model_timeout', modelCalls: [{ purpose: 'first', result: 'timed_out' }],
    });
  });

  it('can be found with the request ID that the caller got', async () => {
    start(providerDown, providerDown);
    const { error } = (await post()).json<{ error: { requestId: string } }>();

    expect(lineWith('handover failed')?.reqId).toBe(error.requestId);
  });

  it('says what was wrong with a bad request', async () => {
    start();
    await post({ ...request, morningDate: '2026-02-30' });

    expect(lineWith('request failed')).toMatchObject({
      status: 400, code: 'invalid_request', reason: expect.stringContaining('morningDate') as string,
    });
  });

  it('says where an unexpected error happened, but not its message', async () => {
    start();
    app.get('/broken', leakyBug);
    await app.inject({ method: 'GET', url: '/broken' });
    const line = lineWith('request failed');

    expect(line).toMatchObject({ level: 50, status: 500, code: 'internal_error', errorType: 'Error' });
    expect(line?.stack).toEqual(expect.arrayContaining([expect.stringContaining('leakyBug') as string]));
    expect(JSON.stringify(lines)).not.toContain('SECRET');
  });
});

describe('what the logs never contain', () => {
  const { events, proseText } = request;
  const privateTexts = [
    ...events.flatMap(({ guest }) => guest ?? []),
    ...events.map(({ description }) => description.slice(0, 25)),
    ...proseText.split('\n').filter((line) => line.length > 40).map((line) => line.slice(2, 30)),
    'goodwill credit', 'Peter',
  ];

  it.each<[string, Answer[]]>([
    ['a good handover', [good]],
    ['bad summaries', [change('evt_0014', { summary: 'Peter owes 999.' }), change('evt_0014', { summary: 'Peter owes 999.' })]],
    ['a failure whose error repeats private text', [leakyBug, leakyBug]],
  ])('guest names, log text or model text, for %s', async (_name, answers) => {
    start(...answers);
    await post();
    const everything = JSON.stringify(lines);

    expect(lines.length).toBeGreaterThan(1);
    for (const text of [...privateTexts, 'SECRET']) expect(everything).not.toContain(text);
  });
});
