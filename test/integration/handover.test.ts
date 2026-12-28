import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import type { ExtractionInput } from '../../src/services/extraction-model.js';
import { HandoverCache } from '../../src/services/handover-cache.js';
import { FakeExtractionModel, fails, neverAnswers } from '../fakes/fake-extraction-model.js';
import { assembleSample } from '../fixtures/assemble.js';
import { sampleExtraction } from '../fixtures/sample-extraction.js';
import { sampleRequest } from '../fixtures/sample-request.js';

const MEGABYTE = 1024 * 1024;
const answerFor = ({ entries }: ExtractionInput) => sampleExtraction(entries.map(({ id }) => id));

let app: FastifyInstance;

afterEach(async () => {
  await app.close();
});

const start = (...answers: ConstructorParameters<typeof FakeExtractionModel>) => {
  const model = new FakeExtractionModel(...answers);
  app = buildApp({
    logger: false,
    handover: { model, limits: { maxRequestBytes: MEGABYTE, modelTimeoutMs: 50, requestsPerMinute: 10 } },
  });
  return model;
};
const post = (payload: string | object, contentType = 'application/json') =>
  app.inject({ method: 'POST', url: '/handover', headers: { 'content-type': contentType }, payload });

const errorShape = (code: string, retryable: boolean) => ({
  error: {
    code,
    message: expect.stringMatching(/\S/) as string,
    retryable,
    requestId: expect.stringMatching(/\S/) as string,
  },
});

describe('POST /handover', () => {
  it.each(['2026-05-29', '2026-05-30'])('returns the handover for %s', async (morningDate) => {
    start(answerFor);
    const response = await post(sampleRequest(morningDate));

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.json()).toEqual(JSON.parse(JSON.stringify(assembleSample(morningDate).handover)));
  });

  it('uses the cache it is given', async () => {
    const model = new FakeExtractionModel(answerFor);
    app = buildApp({
      logger: false,
      handover: {
        model,
        limits: { maxRequestBytes: MEGABYTE, modelTimeoutMs: 50, requestsPerMinute: 10 },
        cache: new HandoverCache({ maxResults: 10, modelIdentity: 'test' }),
      },
    });
    const first = await post(sampleRequest('2026-05-30'));
    const second = await post(sampleRequest('2026-05-30'));

    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
    expect(model.calls).toHaveLength(1);
  });

  it('answers an empty feed with a warning, without calling the model', async () => {
    const model = start();
    const response = await post({ ...sampleRequest('2026-05-30'), events: [], proseText: '' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      morningDate: '2026-05-30', items: [], sources: {}, otherText: [],
      warnings: ['No input received; verify the feed.'],
    });
    expect(model.calls).toHaveLength(0);
  });

  describe('refuses a bad request with 400, without calling the model', () => {
    const valid = sampleRequest('2026-05-30');

    it.each<[string, string | object, RegExp]>([
      ['malformed JSON', '{"hotel": ', /not valid JSON/],
      ['an empty body', '', /not valid JSON/],
      ['a list', [], /JSON object/],
      ['a missing field', { ...valid, events: undefined }, /events is required/],
      ['a wrong type', { ...valid, proseText: 7 }, /proseText/],
      ['an impossible date', { ...valid, morningDate: '2026-02-30' }, /morningDate/],
      ['a timezone name', { ...valid, hotel: { ...valid.hotel, timezone: 'Asia/Singapore' } }, /hotel\.timezone/],
      ['a duplicate event', { ...valid, events: [valid.events[0], valid.events[0]] }, /duplicate/],
    ])('%s', async (_name, body, message) => {
      const model = start();
      const response = await post(body);

      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual(errorShape('invalid_request', false));
      expect(response.json<{ error: { message: string } }>().error.message).toMatch(message);
      expect(model.calls).toHaveLength(0);
    });
  });

  it('refuses a body that is too large with 413, and says what the limit is', async () => {
    start();
    const response = await post({ ...sampleRequest('2026-05-30'), proseText: 'x'.repeat(MEGABYTE) });

    expect(response.statusCode).toBe(413);
    expect(response.json()).toEqual(errorShape('request_too_large', false));
    expect(response.json<{ error: { message: string } }>().error.message).toContain('1 MB');
  });

  it('does not read JSON that is sent as plain text, and answers 415', async () => {
    start();
    const response = await post(JSON.stringify(sampleRequest('2026-05-30')), 'text/plain');

    expect(response.statusCode).toBe(415);
    expect(response.json()).toEqual(errorShape('unsupported_media_type', false));
  });

  it('uses the same error format for an address that cannot be read', async () => {
    start();
    const response = await app.inject({ method: 'GET', url: '/%zz' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual(errorShape('not_found', false));
  });

  it('explains which content type to use, with 415', async () => {
    start();
    const response = await post('hotel=1', 'application/x-www-form-urlencoded');

    expect(response.statusCode).toBe(415);
    expect(response.json()).toEqual(errorShape('unsupported_media_type', false));
    expect(response.json<{ error: { message: string } }>().error.message).toContain('application/json');
  });

  describe('reports a failed generation as an error, never as a handover', () => {
    const nothing = () => ({ entries: [], links: [] });

    it.each<[string, ((input: ExtractionInput) => unknown)[], number, string]>([
      ['the model fails twice', [fails, fails], 502, 'model_failed'],
      ['no entry can be validated', [nothing, nothing], 502, 'no_valid_entries'],
      ['the model takes too long', [neverAnswers], 504, 'model_timeout'],
    ])('when %s', async (_name, answers, status, code) => {
      start(...answers);
      const response = await post(sampleRequest('2026-05-30'));

      expect(response.statusCode).toBe(status);
      expect(response.json()).toEqual(errorShape(code, true));
    });
  });

  it('never shows internal details of a failure', async () => {
    const leaks = () => {
      throw new Error('SECRET key sk-123 at /srv/app');
    };
    start(leaks, leaks);
    app.get('/broken', leaks);

    const failed = await post(sampleRequest('2026-05-30'));
    const broken = await app.inject({ method: 'GET', url: '/broken' });

    expect(failed.body).not.toMatch(/SECRET|sk-123|srv/);
    expect(broken.statusCode).toBe(500);
    expect(broken.json()).toEqual(errorShape('internal_error', false));
    expect(broken.body).not.toMatch(/SECRET|sk-123|srv/);
  });

  it('does not exist until a model is configured', async () => {
    app = buildApp({ logger: false });

    expect((await post(sampleRequest('2026-05-30'))).statusCode).toBe(404);
  });
});
