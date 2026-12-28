import { describe, expect, it } from 'vitest';

// Browser code is plain JavaScript, so its types are stated here.
interface MorningsModule {
  listMornings: (events: { timestamp: string }[], timezone: string) => string[];
  formatDay: (date: string) => string;
}
const { listMornings, formatDay } = (await import(
  new URL('../../public/mornings.js', import.meta.url).href
)) as MorningsModule;

const at = (...timestamps: string[]) => timestamps.map((timestamp) => ({ timestamp }));

describe('listMornings', () => {
  it('offers every morning from the first to the last event, latest first', () => {
    const events = at('2026-03-09T23:30:00+08:00', '2026-03-12T05:00:00+08:00');

    expect(listMornings(events, '+08:00')).toEqual(['2026-03-12', '2026-03-11', '2026-03-10']);
  });

  it.each([
    ['exactly 07:00', '2026-03-11T07:00:00+08:00', '2026-03-11'],
    ['just after 07:00', '2026-03-11T07:00:01+08:00', '2026-03-12'],
    ['a time written in UTC', '2026-03-10T16:30:00Z', '2026-03-11'],
    ['the end of a year', '2026-12-31T23:30:00+08:00', '2027-01-01'],
  ])('puts an event at %s on the right morning', (_name, timestamp, morning) => {
    expect(listMornings(at(timestamp), '+08:00')).toEqual([morning]);
  });

  it('uses the timezone of the hotel', () => {
    expect(listMornings(at('2026-03-11T03:00:00Z'), '-05:00')).toEqual(['2026-03-11']);
    expect(listMornings(at('2026-03-11T03:00:00Z'), '+08:00')).toEqual(['2026-03-12']);
  });

  it('offers at most the last 31 mornings', () => {
    const mornings = listMornings(at('2020-01-01T00:00:00Z', '2026-03-10T23:30:00+08:00'), '+08:00');

    expect(mornings).toHaveLength(31);
    expect(mornings[0]).toBe('2026-03-11');
  });

  it.each<[string, { timestamp: string }[], string]>([
    ['no events', [], '+08:00'],
    ['timestamps that cannot be read', at('soon'), '+08:00'],
    ['a timezone that cannot be read', at('2026-03-10T23:30:00+08:00'), 'Asia/Singapore'],
  ])('offers nothing for %s', (_name, events, timezone) => {
    expect(listMornings(events, timezone)).toEqual([]);
  });
});

describe('formatDay', () => {
  it('writes the date without using the timezone of the computer', () => {
    expect(formatDay('2026-05-30')).toBe('Sat 30 May 2026');
    expect(formatDay('2027-01-01')).toBe('Fri 1 Jan 2027');
  });
});
