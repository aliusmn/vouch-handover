import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

// The same place from src/routes and from dist/routes.
const PUBLIC_FOLDER = fileURLToPath(new URL('../../public/', import.meta.url));

export function registerBrowserView(app: FastifyInstance): void {
  void app.register(fastifyStatic, {
    root: PUBLIC_FOLDER,
    // Only files that exist at startup get an address.
    wildcard: false,
    setHeaders: (reply) => {
      // A second line of defence: even if log text became HTML, its scripts would not run.
      reply.header(
        'content-security-policy',
        "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      );
      reply.header('x-content-type-options', 'nosniff');
    },
  });
}
