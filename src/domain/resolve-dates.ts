import type { DateExpression } from '../schemas/extraction.js';
import { toRealDate } from './calendar-date.js';
import { addDays, hotelDate, shiftWindow } from './hotel-time.js';
import type { LogEntry } from './normalize-entries.js';

// The dates a writer may have had in mind as "today", in order. Just after midnight, or in
// prose with no clock time, that can be the evening's date or the morning's.
interface WritingDates {
  possibleToday: string[];
  earliest: string;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// Every date the expression could mean, counted from the entry it was written in.
export function resolveDates(
  { kind, value }: DateExpression,
  entry: LogEntry,
  timezone: string,
): string[] {
  const writing = findWritingDates(entry, timezone);
  if (!writing) return [];

  const candidates = {
    relative_day: () => addToEach(writing, readNumber(value)),
    nights: () => addToEach(writing, readNumber(value) || null),
    weekday: () => nextWeekdays(writing, value),
    calendar: () => readCalendarDate(value, writing.earliest),
    clock: () => nearestClockTimes(value, entry, timezone),
  }[kind]();

  return [...new Set(candidates)].filter((date) => date >= writing.earliest).sort();
}

function findWritingDates(entry: LogEntry, timezone: string): WritingDates | null {
  if (entry.instant === null) return null;

  const date = hotelDate(entry.instant, timezone);
  const dayBefore = addDays(date, -1);
  if (entry.origin === 'prose') return { possibleToday: [dayBefore, date], earliest: dayBefore };

  const isDuringNight = entry.instant <= shiftWindow(date, timezone).end;
  return { possibleToday: isDuringNight ? [dayBefore, date] : [date], earliest: date };
}

function addToEach({ possibleToday }: WritingDates, days: number | null): string[] {
  return days === null ? [] : possibleToday.map((date) => addDays(date, days));
}

function nextWeekdays({ possibleToday }: WritingDates, name: string): string[] {
  const wanted = WEEKDAYS.findIndex((day) =>
    [day, day.slice(0, 3)].includes(name.trim().toLowerCase()),
  );
  if (wanted === -1) return [];

  return possibleToday.flatMap((date) => {
    const daysAhead = (wanted - new Date(date).getUTCDay() + 7) % 7;
    const next = addDays(date, daysAhead);
    // "Saturday" written on a Saturday evening may mean that day or the next one.
    const isSameEvening = daysAhead === 0 && possibleToday.length === 1;
    return isSameEvening ? [next, addDays(next, 7)] : [next];
  });
}

function readCalendarDate(value: string, anchor: string): string[] {
  const match = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return [];
  const [, year, month, day] = match;
  const parts = { day: Number(day), month: Number(month), year: year ? Number(year) : null };
  const date = toRealDate(parts, anchor);
  return date ? [date] : [];
}

// Usually the next time the clock shows it. A time that passed earlier in the same shift is kept
// too, because "left at 05:00" is often written down an hour later.
function nearestClockTimes(value: string, entry: LogEntry, timezone: string): string[] {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match || entry.instant === null) return [];
  const date = hotelDate(entry.instant, timezone);
  if (entry.origin === 'prose') return [date];

  const [, hour = '', minute = ''] = match;
  const sameDay = Date.parse(`${date}T${hour.padStart(2, '0')}:${minute}:59${timezone}`);
  if (sameDay >= entry.instant) return [date];

  const today = shiftWindow(date, timezone);
  const shiftStart = entry.instant <= today.end ? today.start : today.end;
  const next = addDays(date, 1);
  return sameDay > shiftStart ? [date, next] : [next];
}

// Whole numbers only, short enough to stay within real dates.
function readNumber(value: string): number | null {
  return /^-?\d{1,3}$/.test(value.trim()) ? Number(value) : null;
}
