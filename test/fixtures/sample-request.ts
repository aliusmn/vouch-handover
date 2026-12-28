import { readFileSync } from 'node:fs';
import type { HandoverRequest } from '../../src/schemas/handover-request.js';

export function sampleRequest(morningDate: string): HandoverRequest {
  const { hotel, events } = JSON.parse(readFileSync('data/events.json', 'utf8')) as Pick<
    HandoverRequest,
    'hotel' | 'events'
  >;
  return { hotel, events, proseText: readFileSync('data/night-logs.md', 'utf8'), morningDate };
}
