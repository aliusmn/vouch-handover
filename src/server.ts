import { buildApp } from './app.js';

const port = Number(process.env.PORT ?? 3000);
const app = buildApp();

try {
  // Hosts such as Render only reach the server on all interfaces, not on localhost.
  await app.listen({ port, host: '0.0.0.0' });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
