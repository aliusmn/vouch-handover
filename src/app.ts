import Fastify, { type FastifyInstance } from 'fastify';
import { registerHealthRoute } from './routes/health.js';

export interface AppOptions {
  logger?: boolean;
}

export function buildApp({ logger = true }: AppOptions = {}): FastifyInstance {
  const app = Fastify({ logger });

  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send({
      error: {
        code: 'not_found',
        message: 'This address does not exist.',
        retryable: false,
        requestId: request.id,
      },
    }),
  );

  registerHealthRoute(app);

  return app;
}
