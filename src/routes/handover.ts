import type { FastifyInstance } from 'fastify';
import { parseHandoverRequest } from '../schemas/handover-request.js';
import { generateHandover, type GenerateOptions } from '../services/generate-handover.js';
import { InvalidRequestError } from './error-response.js';

export function registerHandoverRoute(app: FastifyInstance, options: GenerateOptions): void {
  app.post('/handover', async (request) => {
    const parsed = parseHandoverRequest(request.body);
    if (!parsed.ok) throw new InvalidRequestError(parsed.message);

    const { handover } = await generateHandover(parsed.value, options);
    return handover;
  });
}
