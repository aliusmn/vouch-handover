import type { FastifyInstance } from 'fastify';

export function registerHealthRoute(app: FastifyInstance): void {
  // The host calls this all the time, so only problems are logged.
  app.get('/health', { logLevel: 'warn' }, () => ({ status: 'ok' }));
}
