import type { HandoverRequest } from '../schemas/handover-request.js';
import { isInShift, shiftWindow } from './hotel-time.js';
import { parseProse } from './parse-prose.js';

export interface LogEntry {
  id: string;
  origin: 'event' | 'prose';
  type: string | null;
  text: string;
  // Milliseconds since 1970 UTC. Null when the entry could not be dated.
  instant: number | null;
  nightEnding: string | null;
  room: string | null;
  guest: string | null;
  status: 'open' | 'resolved' | null;
}

export interface OtherText {
  id: string;
  text: string;
}

export interface Timeline {
  entries: LogEntry[];
  otherText: OtherText[];
  warnings: string[];
  counts: { received: number; droppedAfterCutoff: number; undated: number };
}

type HotelEvent = HandoverRequest['events'][number];

const STATUSES = new Map<string, 'open' | 'resolved'>([
  ['pending', 'open'],
  ['unresolved', 'open'],
  ['resolved', 'resolved'],
]);

export function normalizeEntries(request: HandoverRequest): Timeline {
  const { hotel, events, proseText, morningDate } = request;
  const prose = parseProse(proseText, morningDate);
  const proseId = createProseIds(events);

  const received = [
    ...events.map(toEventEntry).sort(byId),
    ...prose.entries.map((entry) => ({
      ...toProseEntry(entry.text, entry.nightEnding, hotel.timezone),
      id: proseId(entry.id),
    })),
  ];
  const otherText = prose.introduction.map((text, index) => ({
    id: proseId(`prose_introduction_${String(index + 1)}`),
    text,
  }));

  // `events` and `received` still hold late entries. Only what is in `kept` may be returned.
  const window = shiftWindow(morningDate, hotel.timezone);
  const kept = received.filter(({ instant }) => instant === null || instant <= window.end);
  const keptIds = new Set(kept.map(({ id }) => id));
  const undated = kept.filter(({ instant }) => instant === null);
  const hasEntryThisShift = kept.some(
    ({ instant }) => instant !== null && isInShift(instant, window),
  );

  return {
    entries: kept.filter(({ text }) => !isBlank(text)).sort(byInstant),
    otherText,
    warnings: [
      ...describeFeed(received.length, hasEntryThisShift, morningDate),
      ...describeEvents(events.filter(({ id }) => keptIds.has(id))),
      ...describeUndated(undated),
    ],
    counts: {
      received: received.length,
      droppedAfterCutoff: received.length - kept.length,
      undated: undated.length,
    },
  };
}

function toEventEntry(event: HotelEvent): LogEntry {
  return {
    id: event.id,
    origin: 'event',
    type: event.type,
    text: event.description,
    instant: Date.parse(event.timestamp),
    nightEnding: null,
    room: blankToNull(event.room),
    guest: blankToNull(event.guest),
    status: STATUSES.get(event.status) ?? 'open',
  };
}

function toProseEntry(
  text: string,
  nightEnding: string | null,
  timezone: string,
): Omit<LogEntry, 'id'> {
  return {
    origin: 'prose',
    type: null,
    text,
    // Prose has no clock time, so it is placed at the end of its night.
    instant: nightEnding === null ? null : shiftWindow(nightEnding, timezone).end,
    nightEnding,
    room: null,
    guest: null,
    status: null,
  };
}

// Event IDs come from the caller, so one could look like an ID we generate.
function createProseIds(events: HotelEvent[]): (id: string) => string {
  const eventIds = new Set(events.map(({ id }) => id));
  return (id) => {
    let unused = id;
    while (eventIds.has(unused)) unused += '_prose';
    return unused;
  };
}

function describeFeed(receivedCount: number, hasEntryThisShift: boolean, morningDate: string) {
  if (receivedCount === 0) return ['No input received; verify the feed.'];
  if (hasEntryThisShift) return [];
  return [`Nothing was received that is dated to the shift ending on ${morningDate}; verify the feed.`];
}

function describeEvents(events: HotelEvent[]): string[] {
  return events.flatMap(({ id, status, description }) => {
    if (isBlank(description)) return [`Event ${id} has no description, so it is not shown.`];
    if (!STATUSES.has(status)) return [`Event ${id} has an unknown status, so it is treated as open.`];
    return [];
  });
}

function describeUndated(undated: LogEntry[]): string[] {
  if (undated.length === 0) return [];
  const names = undated.map(({ id }) => id).join(', ');
  return [`No date could be read for: ${names}. This text may belong to another shift.`];
}

function byId(a: LogEntry, b: LogEntry): number {
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

// Sorting is stable: at the same instant, events stay before prose and prose stays in written order.
function byInstant(a: LogEntry, b: LogEntry): number {
  if (a.instant === b.instant) return 0;
  if (a.instant === null) return 1;
  if (b.instant === null) return -1;
  return a.instant - b.instant;
}

function blankToNull(value: string | null): string | null {
  return value === null || isBlank(value) ? null : value;
}

function isBlank(text: string): boolean {
  return text.trim() === '';
}
