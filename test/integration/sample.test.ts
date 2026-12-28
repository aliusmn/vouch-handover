import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { parseHandoverRequest } from '../../src/schemas/handover-request.js';
import { sampleRequest } from '../fixtures/sample-request.js';

describe('GET /sample', () => {
  let app: FastifyInstance;

  beforeEach(() => {
    app = buildApp({ logger: false });
  });
  afterEach(async () => {
    await app.close();
  });

  it('returns a complete request body for the latest morning in the data', async () => {
    const response = await app.inject({ method: 'GET', url: '/sample' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(sampleRequest('2026-05-30'));
    expect(parseHandoverRequest(response.json())).toMatchObject({ ok: true });
  });
});
