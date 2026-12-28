import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { NOT_FOUND, toErrorResponse, withRequestId } from './routes/error-response.js';
import { registerHandoverRoute } from './routes/handover.js';
import { registerHealthRoute } from './routes/health.js';
import { registerSampleRoute } from './routes/sample.js';
import type { ExtractionModel } from './services/extraction-model.js';

const DEFAULT_MAX_REQUEST_BYTES = 1024 * 1024;

export interface AppOptions {
  logger?: boolean;
  // Without a model there is no handover route.
  handover?: {
    model: ExtractionModel;
    limits: { maxRequestBytes: number; modelTimeoutMs: number };
  };
}

export function buildApp({ logger = true, handover }: AppOptions = {}): FastifyInstance {
  const maxRequestBytes = handover?.limits.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES;
  const app = Fastify({
    logger,
    bodyLimit: maxRequestBytes,
    // Raised for an address that cannot be read, before any route or handler is chosen.
    frameworkErrors: (_error, request, reply) => {
      sendNotFound(request, reply);
    },
  });
  // Fastify reads plain text by default. JSON sent that way would fail with a confusing message.
  app.removeContentTypeParser('text/plain');

  app.setNotFoundHandler(sendNotFound);
  app.setErrorHandler((error, request, reply) => {
    const { status, body } = toErrorResponse(error, { requestId: request.id, maxRequestBytes });
    // Only the code: the error itself may hold a key or log text.
    request.log.warn({ status, code: body.error.code }, 'request failed');
    return reply.status(status).send(body);
  });

  registerHealthRoute(app);
  registerSampleRoute(app);
  if (handover) {
    const { model, limits } = handover;
    registerHandoverRoute(app, { model, timeoutMs: limits.modelTimeoutMs });
  }

  return app;
}

function sendNotFound(request: FastifyRequest, reply: FastifyReply): void {
  const { status, body } = withRequestId(NOT_FOUND, request.id);
  void reply.status(status).send(body);
}
