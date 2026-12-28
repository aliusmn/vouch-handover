import { describe, expect, it } from 'vitest';
import { resolveDates } from '../../src/domain/resolve-dates.js';
import type { DateExpression } from '../../src/schemas/extraction.js';
import { makeEntry } from '../fixtures/builders.js';

const TIMEZONE = '+08:00';

type Kind = DateExpression['kind'];

const event = (timestamp: string) => makeEntry({ instant: Date.parse(timestamp) });
const prose = (nightEnding: string) =>
  makeEntry({
    origin: 'prose',
    nightEnding,
    instant: Date.parse(`${nightEnding}T07:00:00${TIMEZONE}`),
  });

const fromEvent = (timestamp: string, kind: Kind, value: string) =>
  resolveDates({ kind, value }, event(timestamp), TIMEZONE);
const fromProse = (nightEnding: string, kind: Kind, value: string) =>
  resolveDates({ kind, value }, prose(nightEnding), TIMEZONE);

// In 2026, 29 May is a Friday and 30 May is a Saturday.
describe('resolveDates', () => {
  describe('relative days', () => {
    it.each([
      ['tomorrow, before midnight', '2026-05-29T23:40:00+08:00', '1', ['2026-05-30']],
      ['tomorrow, after midnight', '2026-05-30T00:45:00+08:00', '1', ['2026-05-30', '2026-05-31']],
      ['tomorrow, at exactly 07:00', '2026-05-30T07:00:00+08:00', '1', ['2026-05-30', '2026-05-31']],
      ['tomorrow, just after the shift', '2026-05-30T07:00:01+08:00', '1', ['2026-05-31']],
      ['today, after midnight', '2026-05-30T00:45:00+08:00', '0', ['2026-05-30']],
      ['in two days, over a month end', '2026-05-30T23:00:00+08:00', '2', ['2026-06-01']],
      ['yesterday', '2026-05-30T23:00:00+08:00', '-1', []],
    ])('%s', (_name, timestamp, value, expected) => {
      expect(fromEvent(timestamp, 'relative_day', value)).toEqual(expected);
    });

    it('keeps both readings of "tomorrow" in prose, where the time is unknown', () => {
      expect(fromProse('2026-05-28', 'relative_day', '1')).toEqual(['2026-05-28', '2026-05-29']);
    });

    it('uses the hotel date, not the UTC date or the written offset', () => {
      expect(fromEvent('2026-05-29T15:40:00Z', 'relative_day', '1')).toEqual(['2026-05-30']);
      expect(
        resolveDates({ kind: 'relative_day', value: '1' }, event('2026-05-30T02:00:00Z'), '-05:00'),
      ).toEqual(['2026-05-30']);
    });
  });

  describe('length of stay', () => {
    it.each([
      ['before midnight', '2026-05-26T23:50:00+08:00', '4', ['2026-05-30']],
      ['after midnight', '2026-05-27T00:30:00+08:00', '4', ['2026-05-30', '2026-05-31']],
      ['in the afternoon', '2026-05-26T15:00:00+08:00', '1', ['2026-05-27']],
      ['zero nights', '2026-05-26T23:50:00+08:00', '0', []],
    ])('%s', (_name, timestamp, value, expected) => {
      expect(fromEvent(timestamp, 'nights', value)).toEqual(expected);
    });
  });

  describe('weekdays', () => {
    it.each([
      ['the next day', '2026-05-29T23:40:00+08:00', 'saturday', ['2026-05-30']],
      ['later that week', '2026-05-26T23:25:00+08:00', 'Saturday', ['2026-05-30']],
      ['a short name', '2026-05-26T23:25:00+08:00', 'Sat', ['2026-05-30']],
      ['the same day, after midnight', '2026-05-30T00:45:00+08:00', 'saturday', ['2026-05-30']],
      ['the day that just ended', '2026-05-30T00:45:00+08:00', 'friday', ['2026-06-05']],
      ['the same day, late in the evening', '2026-05-30T23:30:00+08:00', 'saturday', ['2026-05-30', '2026-06-06']],
    ])('%s', (_name, timestamp, value, expected) => {
      expect(fromEvent(timestamp, 'weekday', value)).toEqual(expected);
    });

    it('keeps both readings in prose written on that weekday', () => {
      expect(fromProse('2026-05-31', 'weekday', 'saturday')).toEqual(['2026-05-30', '2026-06-06']);
      expect(fromProse('2026-05-30', 'weekday', 'saturday')).toEqual(['2026-05-30']);
    });
  });

  describe('calendar dates', () => {
    it.each([
      ['a full date', '2026-05-26T23:25:00+08:00', '2026-05-30', ['2026-05-30']],
      ['no year', '2026-05-26T23:25:00+08:00', '05-30', ['2026-05-30']],
      ['no year, over a year end', '2026-12-31T23:00:00+08:00', '01-02', ['2027-01-02']],
      ['the day of the entry', '2026-05-30T00:45:00+08:00', '2026-05-30', ['2026-05-30']],
      ['a date before the entry', '2026-05-30T00:45:00+08:00', '2026-05-28', []],
      ['a date that does not exist', '2026-05-26T23:25:00+08:00', '2026-02-30', []],
    ])('%s', (_name, timestamp, value, expected) => {
      expect(fromEvent(timestamp, 'calendar', value)).toEqual(expected);
    });

    it('accepts either date of a prose night', () => {
      expect(fromProse('2026-05-28', 'calendar', '2026-05-27')).toEqual(['2026-05-27']);
      expect(fromProse('2026-05-28', 'calendar', '2026-05-26')).toEqual([]);
    });
  });

  describe('clock times', () => {
    it.each([
      ['later the same morning', '2026-05-29T04:50:00+08:00', '05:30', ['2026-05-29']],
      ['the next morning', '2026-05-28T23:40:00+08:00', '05:30', ['2026-05-29']],
      ['the same minute', '2026-05-29T05:30:00+08:00', '05:30', ['2026-05-29']],
      ['one digit for the hour', '2026-05-29T04:50:00+08:00', '5:30', ['2026-05-29']],
      ['a time that passed earlier this night', '2026-05-30T06:00:00+08:00', '05:00', ['2026-05-30', '2026-05-31']],
      ['a time that passed earlier this evening', '2026-05-29T23:40:00+08:00', '23:00', ['2026-05-29', '2026-05-30']],
      ['a time that passed before this shift', '2026-05-29T23:40:00+08:00', '06:59', ['2026-05-30']],
      ['an evening time, written after midnight', '2026-05-30T01:00:00+08:00', '23:00', ['2026-05-30']],
      ['a time that does not exist', '2026-05-29T04:50:00+08:00', '25:30', []],
    ])('%s', (_name, timestamp, value, expected) => {
      expect(fromEvent(timestamp, 'clock', value)).toEqual(expected);
    });

    it('means the morning the night ends on in prose', () => {
      expect(fromProse('2026-05-28', 'clock', '05:30')).toEqual(['2026-05-28']);
    });
  });

  describe('gives no date when it cannot read one', () => {
    it.each<[Kind, string]>([
      ['relative_day', 'soon'],
      ['relative_day', '1.5'],
      ['relative_day', '99999999'],
      ['nights', 'four'],
      ['nights', '-2'],
      ['weekday', 'someday'],
      ['weekday', 'sunny'],
      ['calendar', '30/05'],
      ['calendar', '2026-05-30 or so'],
      ['clock', 'morning'],
      ['clock', ''],
    ])('%s "%s"', (kind, value) => {
      expect(fromEvent('2026-05-29T23:40:00+08:00', kind, value)).toEqual([]);
    });

    it.each<[Kind, string]>([
      ['relative_day', '1'],
      ['weekday', 'saturday'],
      ['calendar', '05-30'],
      ['clock', '05:30'],
    ])('an undated entry with %s "%s"', (kind, value) => {
      const undated = makeEntry({ origin: 'prose', instant: null, nightEnding: null });

      expect(resolveDates({ kind, value }, undated, TIMEZONE)).toEqual([]);
    });
  });
});
