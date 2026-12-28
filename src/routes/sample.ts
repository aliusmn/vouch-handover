import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { morningOf } from '../domain/hotel-time.js';

// The same place from src/routes and from dist/routes.
const DATA_FOLDER = new URL('../../data/', import.meta.url);

const sampleFileSchema = z.object({
  hotel: z.looseObject({ timezone: z.string() }),
  events: z.array(z.looseObject({ timestamp: z.string() })).min(1),
});

// The supplied data as a ready request body, so the browser has something to start with.
export function registerSampleRoute(app: FastifyInstance): void {
  app.get('/sample', async () => {
    const [eventsFile, proseText] = await Promise.all([
      readFile(new URL('events.json', DATA_FOLDER), 'utf8'),
      readFile(new URL('night-logs.md', DATA_FOLDER), 'utf8'),
    ]);
    const { hotel, events } = sampleFileSchema.parse(JSON.parse(eventsFile));
    const latest = Math.max(...events.map(({ timestamp }) => Date.parse(timestamp)));

    return { hotel, events, proseText, morningDate: morningOf(latest, hotel.timezone) };
  });
}
