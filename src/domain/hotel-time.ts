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

export function hotelHour(instant: number, timezone: string): number {
  return atHotelClock(instant, timezone).getUTCHours();
}

export function addDays(date: string, days: number): string {
  return toIsoDate(new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS));
}

export function formatHotelTime(instant: number, timezone: string): string {
  const clock = atHotelClock(instant, timezone);
  const month = clock.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const time = clock.toISOString().slice(11, 16);
  return `${String(clock.getUTCDate())} ${month} ${String(clock.getUTCFullYear())}, ${time}`;
}

// A Date whose UTC fields read like the hotel's wall clock. Use only its UTC methods.
function atHotelClock(instant: number, timezone: string): Date {
  const offset = -Date.parse(`1970-01-01T00:00:00${timezone}`);
  return new Date(instant + offset);
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
