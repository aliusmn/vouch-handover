import type { Thread } from './build-threads.js';
import type { HandoverContext } from './compute-state.js';
import { isGuestMessage } from './guest-message.js';
import { addDays, hotelDate, isInShift } from './hotel-time.js';
import type { LogEntry } from './normalize-entries.js';
import { resolveDates } from './resolve-dates.js';
import type { Report } from './validate-extraction.js';

export interface Departure {
  // Every plausible date. Entries that disagree are all kept.
  dates: string[];
  // The entries that say so.
  refs: string[];
}

// Finds when the guest of an issue may leave, from the issue itself or from what else is known
// about the same guest in the same room.
export function findDeparture(thread: Thread, context: HandoverContext): Departure {
  const mentions = findMentions(thread, context);
  return {
    dates: [...new Set(mentions.flatMap(({ dates }) => dates))].sort(),
    refs: mentions.map(({ entry }) => entry.id),
  };
}

// True when the guest left before midnight, or earlier that day, and this shift reported it. The
// date is then yesterday's, but this is the first handover that can mention it.
export function hasLeftThisShift(thread: Thread, context: HandoverContext): boolean {
  const { window, timezone } = context;
  const dayBefore = addDays(hotelDate(window.end, timezone), -1);
  return findMentions(thread, context).some(
    ({ entry, dates }) =>
      entry.instant !== null && isInShift(entry.instant, window) && dates.includes(dayBefore),
  );
}

function findMentions(
  thread: Thread,
  { reports, entries, timezone }: HandoverContext,
): { entry: LogEntry; dates: string[] }[] {
  return entries.flatMap((entry) => {
    const dates = reports
      .filter(({ entryId }) => entryId === entry.id)
      .filter((report) => thread.reports.includes(report) || isSameGuest(thread, report, entry))
      .flatMap((report) => departureDates(report, entry, timezone));
    return dates.length > 0 ? [{ entry, dates }] : [];
  });
}

function isSameGuest(thread: Thread, report: Report, entry: LogEntry): boolean {
  const isSameRoom = [...report.rooms, entry.room].some(
    (room) => room !== null && thread.rooms.includes(room),
  );
  if (!isSameRoom || isGuestMessage(report, entry)) return false;

  // Staff rarely name the guest in prose, but one entry about one room is about one guest.
  const isSameEntry = thread.reports.some(({ entryId }) => entryId === entry.id);
  return isSameEntry || (thread.guest !== null && thread.guest === entry.guest);
}

function departureDates({ facts }: Report, entry: LogEntry, timezone: string): string[] {
  const isCheckIn = facts.some(({ kind }) => kind === 'check_in');

  return facts.flatMap(({ kind, date }) => {
    if (kind !== 'departure' || date === null) return [];
    // "Staying 4 nights" can only be counted from the night the guest arrived.
    if (date.kind === 'nights' && !isCheckIn) return [];
    return resolveDates(date, entry, timezone);
  });
}
