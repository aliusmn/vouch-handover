import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import { registerBrowserView } from './routes/browser-view.js';
import {
  describeForLog,
  NOT_FOUND,
  toErrorResponse,
  withRequestId,
} from './routes/error-response.js';
import { handoverRoute } from './routes/handover.js';
import { registerHealthRoute } from './routes/health.js';
import { registerSampleRoute } from './routes/sample.js';
import type { ExtractionModel } from './services/extraction-model.js';
import type { HandoverCache } from './services/handover-cache.js';
import type { ModelInfo } from './services/handover-log.js';
import { trustProxies } from './trusted-proxies.js';

const DEFAULT_MAX_REQUEST_BYTES = 1024 * 1024;

export interface AppOptions {
  logger?: NonNullable<FastifyServerOptions['logger']>;
  // How many proxies stand in front of the server. Each adds one address to X-Forwarded-For.
  trustedProxyHops?: number;
  // Without a model there is no handover route.
  handover?: {
    model: ExtractionModel;
    modelInfo?: ModelInfo;
    limits: { maxRequestBytes: number; modelTimeoutMs: number; requestsPerMinute: number };
    cache?: HandoverCache;
  };
}

export function buildApp({
  logger = true,
  trustedProxyHops = 0,
  handover,
}: AppOptions = {}): FastifyInstance {
  const maxRequestBytes = handover?.limits.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES;
  const app = Fastify({
    logger,
    bodyLimit: maxRequestBytes,
    trustProxy: trustProxies(trustedProxyHops),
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
    const details = { status, code: body.error.code, ...describeForLog(error) };
    if (status === 500) request.log.error(details, 'request failed');
    else request.log.warn(details, 'request failed');
    return reply.status(status).send(body);
  });

  registerBrowserView(app);
  registerHealthRoute(app);
  registerSampleRoute(app);
  if (handover) {
    const { model, modelInfo, limits, cache } = handover;
    void app.register(handoverRoute, {
      model,
      timeoutMs: limits.modelTimeoutMs,
      requestsPerMinute: limits.requestsPerMinute,
      ...(cache ? { cache } : {}),
      ...(modelInfo ? { modelInfo } : {}),
    });
  }

  return app;
}

function sendNotFound(request: FastifyRequest, reply: FastifyReply): void {
  const { status, body } = withRequestId(NOT_FOUND, request.id);
  void reply.status(status).send(body);
}
