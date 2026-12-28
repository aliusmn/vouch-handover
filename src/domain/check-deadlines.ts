import type { Fact } from '../schemas/extraction.js';
import { legalDuties, type Thread } from './build-threads.js';
import { evaluateReport, findOpenRooms, type HandoverContext } from './compute-state.js';
import { isGuestMessage } from './guest-message.js';
import { formatHotelTime } from './hotel-time.js';
import type { LogEntry } from './normalize-entries.js';
import { isFinished } from './open-rooms.js';
import type { Report } from './validate-extraction.js';

// The name of the duty to report guests to the authorities. Its deadline starts at check-in.
export const GUEST_REPORTING = 'guest_reporting';

const HOUR_MS = 60 * 60 * 1000;

export interface DeadlineCheck {
  // Written by code, never by the model.
  sentences: string[];
  // The check-ins the calculation is based on.
  refs: string[];
}

export function checkDeadlines(thread: Thread, context: HandoverContext): DeadlineCheck {
  const hours = findStatedHours(thread);
  if (hours === null || !hasGuestReportingDuty(thread)) return { sentences: [], refs: [] };

  const checked = findOpenRooms(thread, context).map((room) => ({
    room,
    checkIn: findCheckIn(room, thread, context),
  }));
  const known = checked.flatMap(({ room, checkIn }) => (checkIn ? [{ room, checkIn }] : []));
  const unknownRooms = checked.flatMap(({ room, checkIn }) => (checkIn ? [] : [room]));

  return {
    sentences: [
      ...known.map(({ room, checkIn }) => describeDeadline(room, checkIn.instant, hours, context)),
      ...describeUnknown(unknownRooms),
    ],
    refs: [...new Set(known.map(({ checkIn }) => checkIn.id))],
  };
}

function hasGuestReportingDuty({ reports }: Thread): boolean {
  return reports.some((report) => legalDuties(report).includes(GUEST_REPORTING));
}

// The deadline that was stated last.
function findStatedHours({ reports }: Thread): number | null {
  const stated = reports
    .flatMap(({ facts }) => facts)
    .findLast(({ kind }) => kind === 'deadline_hours');
  return stated?.value ? Number(stated.value) : null;
}

// The last check-in of the same guest before the problem was first logged. Null if we cannot
// tell, because a wrong check-in would give a wrong deadline.
function findCheckIn(
  room: string,
  thread: Thread,
  context: HandoverContext,
): { id: string; instant: number } | null {
  const { reports, entries } = context;
  const entryOf = (report: Report) => entries.find(({ id }) => id === report.entryId);
  const openedBy = findOpeningReport(room, thread, context);
  const logged = openedBy && entryOf(openedBy);
  if (!logged) return null;

  const checkIns = reports.flatMap((report) => {
    const entry = entryOf(report);
    const isCheckIn = hasFact(report, 'check_in') && report.rooms.includes(room);
    return entry && isCheckIn && isSameArrival(report, entry, logged)
      ? [{ id: entry.id, instant: entry.instant }]
      : [];
  });

  return checkIns.reduce<{ id: string; instant: number } | null>(
    (latest, { id, instant }) =>
      instant !== null && (!latest || instant > latest.instant) ? { id, instant } : latest,
    null,
  );
}

// The first report about the room since it was last done. Earlier ones were about another guest.
function findOpeningReport(
  room: string,
  { reports }: Thread,
  context: HandoverContext,
): Report | undefined {
  const lastDone = reports.findLastIndex(
    (report) =>
      isFinished(report) &&
      !evaluateReport(report, context)?.isOpen &&
      (report.rooms.length === 0 || report.rooms.includes(room)),
  );
  return reports.slice(lastDone + 1).find(({ rooms }) => rooms.includes(room));
}

function isSameArrival(report: Report, entry: LogEntry, logged: LogEntry): boolean {
  // Prose has no clock time, so a deadline counted from it would be invented.
  if (entry.origin === 'prose' || isGuestMessage(report, entry)) return false;
  if (entry.instant === null || logged.instant === null) return false;
  if (entry.instant > logged.instant) return false;
  return entry.id === logged.id || (entry.guest !== null && entry.guest === logged.guest);
}

function hasFact({ facts }: Report, wanted: Fact['kind']): boolean {
  return facts.some(({ kind }) => kind === wanted);
}

function describeDeadline(
  room: string,
  checkIn: number,
  hours: number,
  { window, timezone }: HandoverContext,
): string {
  const deadline = checkIn + hours * HOUR_MS;
  const verb = window.end > deadline ? 'passed on' : 'is';
  return (
    `Room ${room} checked in on ${formatHotelTime(checkIn, timezone)}, ` +
    `so its ${String(hours)}-hour deadline ${verb} ${formatHotelTime(deadline, timezone)}.`
  );
}

function describeUnknown(rooms: string[]): string[] {
  const last = rooms.at(-1);
  if (last === undefined) return [];
  if (rooms.length === 1) {
    return [`The log does not show when the guest in room ${last} checked in, so that deadline is unknown.`];
  }
  const names = `${rooms.slice(0, -1).join(', ')} and ${last}`;
  return [`The log does not show when the guests in rooms ${names} checked in, so those deadlines are unknown.`];
}
