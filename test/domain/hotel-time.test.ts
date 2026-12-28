import { afterEach, describe, expect, it } from 'vitest';
import {
  addDays,
  formatHotelTime,
  hotelDate,
  isInShift,
  morningOf,
  shiftWindow,
} from '../../src/domain/hotel-time.js';

const at = (timestamp: string) => Date.parse(timestamp);

describe('shiftWindow', () => {
  it('runs from the previous 07:00 to 07:00 on the morning, in hotel time', () => {
    expect(shiftWindow('2026-03-11', '+08:00')).toEqual({
      start: at('2026-03-10T07:00:00+08:00'),
      end: at('2026-03-11T07:00:00+08:00'),
    });
  });

  it.each([
    ['a negative offset', '2026-03-11', '-05:00', '2026-03-11T12:00:00Z'],
    ['a half-hour offset', '2026-03-11', '+05:30', '2026-03-11T01:30:00Z'],
    ['a negative half-hour offset', '2026-03-11', '-03:30', '2026-03-11T10:30:00Z'],
    ['an offset that puts 07:00 on the previous UTC day', '2026-03-11', '+08:00', '2026-03-10T23:00:00Z'],
  ])('handles %s', (_name, morning, timezone, expectedEnd) => {
    expect(shiftWindow(morning, timezone).end).toBe(at(expectedEnd));
  });

  it.each([
    ['a month', '2026-04-01', '2026-03-31T07:00:00+08:00'],
    ['a year', '2027-01-01', '2026-12-31T07:00:00+08:00'],
    ['a leap day', '2028-03-01', '2028-02-29T07:00:00+08:00'],
  ])('starts on the last day before %s boundary', (_name, morning, expectedStart) => {
    expect(shiftWindow(morning, '+08:00').start).toBe(at(expectedStart));
  });
});

describe('isInShift', () => {
  const window = shiftWindow('2026-03-11', '+08:00');

  it.each([
    ['exactly 07:00 on the morning', '2026-03-11T07:00:00+08:00', true],
    ['one second after the cutoff', '2026-03-11T07:00:01+08:00', false],
    ['exactly 07:00 the day before', '2026-03-10T07:00:00+08:00', false],
    ['one second after the previous 07:00', '2026-03-10T07:00:01+08:00', true],
    ['the previous afternoon', '2026-03-10T15:00:00+08:00', true],
    ['the middle of the night', '2026-03-11T02:00:00+08:00', true],
  ])('%s: %s is %s', (_name, timestamp, expected) => {
    expect(isInShift(at(timestamp), window)).toBe(expected);
  });

  it('gives the same answer when the instant is written with another offset', () => {
    expect(isInShift(at('2026-03-10T23:00:00Z'), window)).toBe(true);
    expect(isInShift(at('2026-03-10T23:00:01Z'), window)).toBe(false);
  });
});

describe('morningOf', () => {
  it.each([
    ['before midnight', '2026-03-10T23:30:00+08:00', '2026-03-11'],
    ['after midnight', '2026-03-11T05:15:00+08:00', '2026-03-11'],
    ['exactly 07:00', '2026-03-11T07:00:00+08:00', '2026-03-11'],
    ['just after 07:00', '2026-03-11T07:00:01+08:00', '2026-03-12'],
  ])('gives the handover morning for an entry logged %s', (_name, timestamp, morning) => {
    expect(morningOf(at(timestamp), '+08:00')).toBe(morning);
    expect(isInShift(at(timestamp), shiftWindow(morning, '+08:00'))).toBe(true);
  });
});

describe('hotelDate', () => {
  it.each([
    ['ahead of UTC, already the next day', '2026-03-10T16:30:00Z', '+08:00', '2026-03-11'],
    ['behind UTC, still the previous day', '2026-03-11T02:00:00Z', '-05:00', '2026-03-10'],
    ['a half-hour offset that crosses midnight', '2026-03-10T18:30:00Z', '+05:30', '2026-03-11'],
    ['a negative half-hour offset', '2026-03-11T03:29:00Z', '-03:30', '2026-03-10'],
    ['a year end', '2026-12-31T16:00:00Z', '+08:00', '2027-01-01'],
  ])('%s', (_name, timestamp, timezone, date) => {
    expect(hotelDate(at(timestamp), timezone)).toBe(date);
  });
});

describe('addDays', () => {
  it.each([
    ['2026-03-10', 1, '2026-03-11'],
    ['2026-03-10', 0, '2026-03-10'],
    ['2026-03-31', 1, '2026-04-01'],
    ['2026-01-01', -1, '2025-12-31'],
    ['2026-02-28', 1, '2026-03-01'],
    ['2028-02-28', 1, '2028-02-29'],
  ])('%s plus %i days is %s', (date, days, expected) => {
    expect(addDays(date, days)).toBe(expected);
  });
});

describe('formatHotelTime', () => {
  it.each([
    ['2026-03-10T16:45:00Z', '+08:00', '11 Mar 2026, 00:45'],
    ['2026-03-10T16:45:00Z', '-03:30', '10 Mar 2026, 13:15'],
    ['2026-12-31T20:05:00Z', '+08:00', '1 Jan 2027, 04:05'],
  ])('%s at %s reads "%s"', (timestamp, timezone, expected) => {
    expect(formatHotelTime(at(timestamp), timezone)).toBe(expected);
  });
});

describe('server timezone', () => {
  const originalTimezone = process.env.TZ;

  afterEach(() => {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  });

  it('never changes a result', () => {
    const resultsWithServerIn = (timezone: string) => {
      process.env.TZ = timezone;
      const instant = at('2026-03-10T16:45:00Z');
      return {
        serverOffset: new Date(instant).getTimezoneOffset(),
        results: [
          shiftWindow('2026-03-11', '+08:00'),
          hotelDate(instant, '+08:00'),
          addDays('2026-03-10', 1),
          formatHotelTime(instant, '+08:00'),
        ],
      };
    };

    const honolulu = resultsWithServerIn('Pacific/Honolulu');
    const auckland = resultsWithServerIn('Pacific/Auckland');

    // Guards the test itself: the server timezone must really have changed.
    expect(honolulu.serverOffset).not.toBe(auckland.serverOffset);
    expect(honolulu.results).toEqual(auckland.results);
  });
});
