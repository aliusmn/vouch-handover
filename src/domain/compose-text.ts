import type { Thread } from './build-threads.js';
import { evaluateReport, findOpenRooms, type HandoverContext } from './compute-state.js';
import { formatDate, formatHotelTime } from './hotel-time.js';
import type { LogEntry } from './normalize-entries.js';
import { containsRoom, type Report } from './validate-extraction.js';

export interface ItemText {
  text: string;
  // The reports whose text is shown.
  shownReports: Report[];
}

export function composeItemText(
  thread: Thread,
  { isOpen, extraSentences }: { isOpen: boolean; extraSentences: string[] },
  context: HandoverContext,
): ItemText {
  const openRooms = findOpenRooms(thread, context);
  // A closed issue only needs its ending.
  const shownReports = isOpen
    ? chooseReports(thread, openRooms, context)
    : thread.reports.slice(-1);
  const sentences = shownReports.map(
    (report) => report.summary ?? quoteReport(report, context),
  );
  const rooms = openRooms.length > 0 ? openRooms : thread.rooms;

  return { text: [nameRooms(sentences.join(' '), rooms), ...extraSentences].join(' '), shownReports };
}

// The latest report tells the current situation. Earlier ones are added only for open rooms it
// does not cover, or when it does not describe the open problem.
function chooseReports(thread: Thread, openRooms: string[], context: HandoverContext): Report[] {
  const isOpen = (report: Report) => evaluateReport(report, context)?.isOpen === true;
  const newestFirst = [...thread.reports].reverse();
  const chosen = new Set(newestFirst.slice(0, 1));

  for (const report of newestFirst.filter(isOpen)) {
    const covered = [...chosen].flatMap(({ rooms }) => rooms);
    const addsRoom = report.rooms.some((room) => openRooms.includes(room) && !covered.includes(room));
    if (addsRoom || ![...chosen].some(isOpen)) chosen.add(report);
  }
  return thread.reports.filter((report) => chosen.has(report));
}

function quoteReport({ entryId }: Report, { entries, timezone }: HandoverContext): string {
  const entry = entries.find(({ id }) => id === entryId);
  return entry ? quoteEntry(entry, timezone) : '';
}

// The date is needed because the original text may say "tomorrow".
export function quoteEntry(entry: LogEntry, timezone: string): string {
  const loggedAt = describeLoggedAt(entry, timezone);
  if (loggedAt === null) return `Undated log entry: "${entry.text}"`;
  const when = entry.origin === 'prose' ? `the ${loggedAt.replace('Night', 'night')}` : loggedAt;
  return `Log entry from ${when}: "${entry.text}"`;
}

export function describeLoggedAt(entry: LogEntry, timezone: string): string | null {
  if (entry.nightEnding !== null) return `Night ending ${formatDate(entry.nightEnding)}`;
  return entry.instant === null ? null : formatHotelTime(entry.instant, timezone);
}

export function nameRooms(text: string, rooms: string[]): string {
  if (rooms.every((room) => containsRoom(text, room))) return text;
  return `${rooms.length === 1 ? 'Room' : 'Rooms'} ${rooms.join(', ')}: ${text}`;
}
