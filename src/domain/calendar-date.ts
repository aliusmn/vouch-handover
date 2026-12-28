export interface DateParts {
  day: number;
  month: number;
  year: number | null;
}

// Returns null for dates that do not exist. A missing year becomes the one closest to the anchor.
export function toRealDate({ day, month, year }: DateParts, anchor: string): string | null {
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
