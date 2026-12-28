import type { LogEntry } from '../../src/domain/normalize-entries.js';
import type { ExtractedReport, Fact } from '../../src/schemas/extraction.js';

export function makeEntry(changes: Partial<LogEntry> = {}): LogEntry {
  return {
    id: 'e1',
    origin: 'event',
    type: 'note',
    text: 'Tap dripping in 101.',
    instant: Date.parse('2026-03-10T23:30:00+08:00'),
    nightEnding: null,
    room: '101',
    guest: 'Sam Example',
    status: 'open',
    ...changes,
  };
}

export function makeReport(changes: Partial<ExtractedReport> = {}): ExtractedReport {
  return {
    summary: 'The tap in room 101 is dripping.',
    action: null,
    outcome: 'open',
    outcomeQuote: 'Tap dripping',
    rooms: ['101'],
    location: null,
    equipment: null,
    facts: [],
    ...changes,
  };
}

export function makeFact(changes: Partial<Fact> = {}): Fact {
  return { kind: 'departure', quote: 'leaves tomorrow', date: null, value: null, ...changes };
}
