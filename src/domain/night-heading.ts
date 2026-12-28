import { addDays } from './hotel-time.js';

export interface NightHeading {
  // The morning the night ends on, or null when the heading has no usable date.
  nightEnding: string | null;
}

interface WrittenDate {
  day: number;
  month: number;
  year: number | null;
  index: number;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const ORDINAL = '(?:st|nd|rd|th)?';
const RANGE = '\\s*(?:[-–—/→]|to|until)\\s*';
const YEAR = '(?:,?\\s+(20\\d{2}))?\\b';

const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
// The lookbehind stops "23:00 - 11 March" from being read as the range "00-11 March".
const DAY_FIRST = new RegExp(
  `(?<![\\d:])(?:(\\d{1,2})${ORDINAL}${RANGE})?(?<!\\d)(\\d{1,2})${ORDINAL}\\s+(?:of\\s+)?(${MONTH})\\b\\.?${YEAR}`,
  'gi',
);
const MONTH_FIRST = new RegExp(
  `\\b(${MONTH})\\.?\\s+(\\d{1,2})${ORDINAL}(?:${RANGE}(\\d{1,2})${ORDINAL})?(?![\\d:])${YEAR}`,
  'gi',
);

// A single # needs a space, so "#5 has no hot water" stays a sentence about room 5.
export const MARKDOWN_HEADING = /^\s{0,3}(?:#{2,6}\s*|#\s+)/;
const NIGHT_WORD = /\b(?:night|shift)\b/i;
// Recognised as dates but never read: 03/04 is ambiguous, and Chinese dates are not supported.
const NUMERIC_DATE = /\b\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?\b/g;
const CHINESE_DATE = /\d{1,2}\s*月\s*\d{1,2}/;
const LOG_WORD = /\b(?:handover|logs?|notes?|report)\b/gi;
const HEADING_FILLER =
  /\b(?:night|shift|morning|of|the|to|from|until|ending|on|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?)\b|\d{1,2}:\d{2}|\d{1,2}\s*[ap]m\b|[^\p{L}\p{N}]/giu;

export function parseNightHeading(line: string, morningDate: string): NightHeading | null {
  const isMarkdown = MARKDOWN_HEADING.test(line);
  // Bold and italic markers would hide the words next to them.
  const content = line.replace(MARKDOWN_HEADING, '').replace(/[*_]/g, ' ').trim();
  const { dates, rest } = extractDates(content);
  const hasDate = dates.length > 0;
  // "Handover 10 March" names a night, but "Night logs" alone is a title.
  const withoutLogWords = hasDate ? rest.replace(LOG_WORD, '') : rest;
  const hasOnlyDateWords =
    /[\p{L}\p{N}]/u.test(content) &&
    withoutLogWords.replace(NUMERIC_DATE, '').replace(HEADING_FILLER, '') === '';

  const isNightHeading = isMarkdown
    ? hasOnlyDateWords ||
      CHINESE_DATE.test(content) ||
      /^(?:night|shift)\s+of\b/i.test(content) ||
      (hasDate && NIGHT_WORD.test(content))
    : hasDate && hasOnlyDateWords && /^night\b/i.test(content);
  if (!isNightHeading) return null;

  return { nightEnding: findNightEnding(content, dates, morningDate) };
}

function findNightEnding(content: string, dates: WrittenDate[], morningDate: string): string | null {
  const dated = dates.find(({ year }) => year !== null);
  const anchor = (dated && toRealDate(dated, morningDate)) ?? morningDate;
  const [first, second, ...others] = dates.map((date) => toRealDate(date, anchor));
  if (!first || second === null || others.length > 0) return null;

  // Two dates that are not consecutive do not describe one night, so we do not guess.
  if (second !== undefined) return second === addDays(first, 1) ? second : null;

  const isMorningDate = /\bmorning\b/i.test(content.slice(0, dates[0]?.index));
  return isMorningDate ? first : addDays(first, 1);
}

// Returns the dates in reading order, and the text with those dates blanked out.
function extractDates(text: string): { dates: WrittenDate[]; rest: string } {
  const dates: WrittenDate[] = [];

  const take = (
    match: string,
    index: number,
    month: number,
    days: (string | undefined)[],
    year?: string,
  ): string => {
    for (const day of days) {
      if (day) dates.push({ day: Number(day), month, year: year ? Number(year) : null, index });
    }
    // Keeping the length means the other patterns still report correct positions.
    return ' '.repeat(match.length);
  };

  const rest = text
    .replace(ISO_DATE, (match: string, year: string, month: string, day: string, index: number) =>
      take(match, index, Number(month), [day], year),
    )
    .replace(
      DAY_FIRST,
      (match: string, from: string, day: string, month: string, year: string, index: number) =>
        take(match, index, monthNumber(month), [from, day], year),
    )
    .replace(
      MONTH_FIRST,
      (match: string, month: string, day: string, to: string, year: string, index: number) =>
        take(match, index, monthNumber(month), [day, to], year),
    );

  // The sort is stable, so the two days of one range stay in order.
  return { dates: dates.sort((a, b) => a.index - b.index), rest };
}

function monthNumber(name: string): number {
  return MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
}

// Returns null for dates that do not exist. A missing year becomes the one closest to the anchor.
function toRealDate({ day, month, year }: WrittenDate, anchor: string): string | null {
  const anchorYear = Number(anchor.slice(0, 4));
  const years = year === null ? [anchorYear - 1, anchorYear, anchorYear + 1] : [year];
  const distance = (date: string) => Math.abs(Date.parse(date) - Date.parse(anchor));

  const [closest] = years
    .map((candidate) => new Date(Date.UTC(candidate, month - 1, day)))
    .filter((date) => date.getUTCMonth() === month - 1 && date.getUTCDate() === day)
    .map((date) => date.toISOString().slice(0, 10))
    .sort((a, b) => distance(a) - distance(b));
  return closest ?? null;
}
