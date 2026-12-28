import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { FakeExtractionModel } from '../fakes/fake-extraction-model.js';

const LIMIT = 10;
// An empty feed is answered without the model, so these tests are about counting only.
const emptyFeed = {
  hotel: { id: 'h1', name: 'Test Hotel', timezone: '+08:00' },
  events: [],
  proseText: '',
  morningDate: '2026-03-11',
};

let app: FastifyInstance;

afterEach(async () => {
  vi.useRealTimers();
  await app.close();
});

const start = (trustedProxyHops = 0) => {
  app = buildApp({
    logger: false,
    trustedProxyHops,
    handover: {
      model: new FakeExtractionModel(),
      limits: { maxRequestBytes: 1024 * 1024, modelTimeoutMs: 50, requestsPerMinute: LIMIT },
    },
  });
};

interface Sender {
  remoteAddress?: string;
  forwardedFor?: string;
  payload?: object;
}
const post = ({ remoteAddress = '10.0.0.1', forwardedFor, payload = emptyFeed }: Sender = {}) =>
  app.inject({
    method: 'POST',
    url: '/handover',
    remoteAddress,
    headers: forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor },
    payload,
  });
// Sends one request after another, so the counting order is certain.
const statuses = async (senders: Sender[]) => {
  const result: number[] = [];
  for (const sender of senders) result.push((await post(sender)).statusCode);
  return result;
};
const times = <Value>(count: number, value: (index: number) => Value) =>
  Array.from({ length: count }, (_, index) => value(index));

describe('rate limit of POST /handover', () => {
  it('refuses request 11 in a minute, and says when to try again', async () => {
    start();
    expect(await statuses(times(LIMIT, () => ({})))).toEqual(times(LIMIT, () => 200));
    const response = await post();
    const wait = Number(response.headers['retry-after']);

    expect(response.statusCode).toBe(429);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(60);
    expect(response.json()).toEqual({
      error: {
        code: 'rate_limited',
        message: `Too many requests. Please try again in ${String(wait)} seconds.`,
        retryable: true,
        requestId: expect.stringMatching(/\S/) as string,
      },
    });
  });

  it('says "1 second" when that is all there is to wait', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    start();
    await statuses(times(LIMIT, () => ({})));
    vi.setSystemTime(Date.now() + 59_500);
    const response = await post();

    expect(response.headers['retry-after']).toBe('1');
    expect(response.json<{ error: { message: string } }>().error.message).toBe(
      'Too many requests. Please try again in 1 second.',
    );
  });

  it('accepts requests again after a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    start();
    await statuses(times(LIMIT, () => ({})));
    expect((await post()).statusCode).toBe(429);

    vi.setSystemTime(Date.now() + 61_000);

    expect((await post()).statusCode).toBe(200);
  });

  it('counts bad requests too', async () => {
    start();
    await statuses(times(LIMIT, () => ({ payload: {} })));

    expect((await post()).statusCode).toBe(429);
  });

  it('gives each client its own limit', async () => {
    start();
    await statuses(times(LIMIT + 1, () => ({ remoteAddress: '10.0.0.1' })));

    expect((await post({ remoteAddress: '10.0.0.2' })).statusCode).toBe(200);
  });

  it.each(['/health', '/sample'])('does not limit %s', async (url) => {
    start();
    await statuses(times(LIMIT + 1, () => ({})));

    for (let count = 0; count < LIMIT * 2; count += 1) {
      const response = await app.inject({ method: 'GET', url, remoteAddress: '10.0.0.1' });
      expect(response.statusCode).toBe(200);
    }
  });

  describe('behind proxies', () => {
    const lastOf = async (senders: Sender[]) => (await statuses(senders)).at(-1);

    it('ignores the forwarding header when no proxy is trusted', async () => {
      start(0);

      expect(await lastOf(times(LIMIT + 1, (index) => ({ forwardedFor: `1.1.1.${String(index)}` })))).toBe(429);
    });

    it('tells clients apart by the address the trusted proxy added', async () => {
      start(1);
      await statuses(times(LIMIT + 1, () => ({ forwardedFor: '2.2.2.2' })));

      expect((await post({ forwardedFor: '2.2.2.2' })).statusCode).toBe(429);
      expect((await post({ forwardedFor: '3.3.3.3' })).statusCode).toBe(200);
    });

    it('is not fooled by an address the client put in the header', async () => {
      start(1);
      const forged = times(LIMIT + 1, (index) => ({ forwardedFor: `1.1.1.${String(index)}, 2.2.2.2` }));

      expect(await lastOf(forged)).toBe(429);
    });

    it('does not trust a visitor who connects directly from the internet', async () => {
      start(1);
      const direct = times(LIMIT + 1, (index) => ({
        remoteAddress: '203.0.113.7', forwardedFor: `1.1.1.${String(index)}`,
      }));

      expect(await lastOf(direct)).toBe(429);
    });

    it.each(['127.0.0.1', '::1', '::ffff:10.0.0.1', '172.20.0.5', 'fd00::1'])(
      'accepts %s as the address of a proxy',
      async (remoteAddress) => {
        start(1);
        await statuses(times(LIMIT + 1, () => ({ remoteAddress, forwardedFor: '2.2.2.2' })));

        expect((await post({ remoteAddress, forwardedFor: '3.3.3.3' })).statusCode).toBe(200);
      },
    );

    it('looks past exactly as many proxies as are trusted', async () => {
      start(2);
      const forged = times(LIMIT + 1, (index) => ({ forwardedFor: `1.1.1.${String(index)}, 2.2.2.2, 10.9.9.9` }));

      expect(await lastOf(forged)).toBe(429);
      expect((await post({ forwardedFor: '3.3.3.3, 10.9.9.9' })).statusCode).toBe(200);
    });
  });
});
