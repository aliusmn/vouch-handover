const DAY_MS = 24 * 60 * 60 * 1000;
const SHIFT_END = '07:00:00';

// Instants are milliseconds since 1970 UTC. Timezones are offsets such as "+08:00".
export interface ShiftWindow {
  start: number;
  end: number;
}

export function shiftWindow(morningDate: string, timezone: string): ShiftWindow {
  const end = Date.parse(`${morningDate}T${SHIFT_END}${timezone}`);
  return { start: end - DAY_MS, end };
}

export function isInShift(instant: number, { start, end }: ShiftWindow): boolean {
  return instant > start && instant <= end;
}

export function hotelDate(instant: number, timezone: string): string {
  return toIsoDate(atHotelClock(instant, timezone));
}

// The morning whose handover covers this instant.
export function morningOf(instant: number, timezone: string): string {
  const date = hotelDate(instant, timezone);
  return instant <= shiftWindow(date, timezone).end ? date : addDays(date, 1);
}

export function addDays(date: string, days: number): string {
  return toIsoDate(new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS));
}

export function formatHotelTime(instant: number, timezone: string): string {
  const clock = atHotelClock(instant, timezone);
  return `${formatDate(toIsoDate(clock))}, ${clock.toISOString().slice(11, 16)}`;
}

export function formatDate(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  const month = day.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  return `${String(day.getUTCDate())} ${month} ${String(day.getUTCFullYear())}`;
}

// A Date whose UTC fields read like the hotel's wall clock. Use only its UTC methods.
function atHotelClock(instant: number, timezone: string): Date {
  const offset = -Date.parse(`1970-01-01T00:00:00${timezone}`);
  return new Date(instant + offset);
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
