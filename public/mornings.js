// Dates are handled as text and UTC values only, so the settings of this computer never matter.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const CUTOFF_HOUR = 7;
const MAX_MORNINGS = 31;
const UTC_OFFSET = /^[+-]\d{2}:\d{2}$/;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Every morning from the first event to the last, latest first. Mornings without events are
 * included, because that night may have been written up as free text.
 */
export function listMornings(events, timezone) {
  if (!UTC_OFFSET.test(timezone)) return [];
  const offset = -Date.parse(`1970-01-01T00:00:00${timezone}`);
  const mornings = events
    .map(({ timestamp }) => Date.parse(timestamp))
    .filter((instant) => !Number.isNaN(instant))
    .map((instant) => startOfMorning(instant + offset));
  if (mornings.length === 0) return [];

  const last = mornings.reduce((a, b) => Math.max(a, b));
  const first = mornings.reduce((a, b) => Math.min(a, b));
  const count = Math.min((last - first) / DAY_MS + 1, MAX_MORNINGS);
  return Array.from({ length: count }, (_, index) => toIsoDate(last - index * DAY_MS));
}

/** Writes 2026-01-31 as "Sat 31 Jan 2026". */
export function formatDay(date) {
  const day = new Date(`${date}T00:00:00Z`);
  const weekday = WEEKDAYS[day.getUTCDay()];
  return `${weekday} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} ${day.getUTCFullYear()}`;
}

// Up to and including 07:00 belongs to the same day, later belongs to the next morning.
function startOfMorning(hotelClock) {
  const sinceCutoff = hotelClock - CUTOFF_HOUR * HOUR_MS - 1;
  return (Math.floor(sinceCutoff / DAY_MS) + 1) * DAY_MS;
}

function toIsoDate(value) {
  return new Date(value).toISOString().slice(0, 10);
}
