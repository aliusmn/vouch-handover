import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import { parseHandoverRequest } from '../schemas/handover-request.js';
import {
  generateHandover,
  type GenerateOptions,
  type ModelCall,
} from '../services/generate-handover.js';
import { describeFailure, describeSuccess, type ModelInfo } from '../services/handover-log.js';
import { errorCodeOf, InvalidRequestError, RateLimitError } from './error-response.js';

const MINUTE_MS = 60_000;

export interface HandoverRouteOptions extends Omit<GenerateOptions, 'onModelCall'> {
  requestsPerMinute: number;
  // Named in the logs.
  modelInfo?: ModelInfo;
}

// Register this as a plugin, so that the rate limit covers this route only.
export async function handoverRoute(
  app: FastifyInstance,
  { requestsPerMinute, modelInfo, ...options }: HandoverRouteOptions,
): Promise<void> {
  // Counts per client address, before the body is read, so bad requests count too.
  await app.register(rateLimit, {
    max: requestsPerMinute,
    timeWindow: MINUTE_MS,
    errorResponseBuilder: (_request, { ttl }) => new RateLimitError(Math.ceil(ttl / 1000)),
  });

  app.post('/handover', async (request) => {
    const parsed = parseHandoverRequest(request.body);
    if (!parsed.ok) throw new InvalidRequestError(parsed.message);

    const modelCalls: ModelCall[] = [];
    const started = Date.now();
    const describeAttempt = () => ({
      request: parsed.value,
      modelInfo,
      modelCalls,
      durationMs: Date.now() - started,
    });
    try {
      const result = await generateHandover(parsed.value, {
        ...options,
        onModelCall: (call) => modelCalls.push(call),
      });
      request.log.info(describeSuccess(describeAttempt(), result), 'handover generated');
      return result.handover;
    } catch (error) {
      request.log.warn(describeFailure(describeAttempt(), errorCodeOf(error)), 'handover failed');
      throw error;
    }
  });
}
