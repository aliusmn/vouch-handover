import { describe, expect, it } from 'vitest';
import type { Thread } from '../../src/domain/build-threads.js';
import { findDeparture, hasLeftThisShift } from '../../src/domain/find-departure.js';
import { shiftWindow } from '../../src/domain/hotel-time.js';
import type { LogEntry } from '../../src/domain/normalize-entries.js';
import type { Report } from '../../src/domain/validate-extraction.js';
import type { DateExpression, Fact } from '../../src/schemas/extraction.js';
import { makeEntry, makeFact, makeReport } from '../fixtures/builders.js';

const TIMEZONE = '+08:00';
const ARRIVAL = '2026-05-26T23:50:00+08:00';
const LATER = '2026-05-30T00:45:00+08:00';

const entry = (id: string, at: string, changes: Partial<LogEntry> = {}) =>
  makeEntry({ id, instant: Date.parse(at), room: '309', guest: 'Ann Example', ...changes });
const report = (id: string, facts: Fact[] = [], changes: Partial<Report> = {}): Report => ({
  ...makeReport({ rooms: ['309'], facts }),
  id,
  entryId: id.split('#')[0] ?? id,
  ...changes,
});
const leaves = (kind: DateExpression['kind'], value: string) =>
  makeFact({ kind: 'departure', date: { kind, value } });
const checkIn = makeFact({ kind: 'check_in', quote: 'checked in' });
const deposit = makeFact({ kind: 'deposit', quote: 'no deposit' });

const stay = report('a#0', [checkIn, leaves('nights', '4')]);
const unpaid = report('b#0', [deposit, leaves('relative_day', '1')]);

const find = (own: Report[], others: Report[], entries: LogEntry[], changes: Partial<Thread> = {}) =>
  findDeparture(
    {
      id: own[0]?.id ?? '',
      reports: own,
      rooms: ['309'],
      guest: 'Ann Example',
      possiblyRelatedTo: [],
      ...changes,
    },
    {
      reports: [...others, ...own],
      entries,
      window: shiftWindow('2026-05-30', TIMEZONE),
      timezone: TIMEZONE,
    },
  );

describe('findDeparture', () => {
  it('keeps every date when two entries disagree, and names both', () => {
    expect(find([unpaid], [stay], [entry('a', ARRIVAL), entry('b', LATER)])).toEqual({
      dates: ['2026-05-30', '2026-05-31'],
      refs: ['a', 'b'],
    });
  });

  it('uses a date from the issue itself', () => {
    expect(find([unpaid], [], [entry('b', LATER)])).toEqual({
      dates: ['2026-05-30', '2026-05-31'],
      refs: ['b'],
    });
  });

  it('finds the date in another entry about the same guest and room', () => {
    const nameless = report('b#0', [deposit]);

    expect(find([nameless], [stay], [entry('a', ARRIVAL), entry('b', LATER)])).toEqual({
      dates: ['2026-05-30'],
      refs: ['a'],
    });
  });

  it('finds the date when only the room field of the other entry names the room', () => {
    const withoutRoom = { ...stay, rooms: [] };

    expect(find([report('b#0')], [withoutRoom], [entry('a', ARRIVAL), entry('b', LATER)]).refs).toEqual(['a']);
  });

  it('returns nothing when no departure is known', () => {
    expect(find([report('b#0', [deposit])], [], [entry('b', LATER)])).toEqual({ dates: [], refs: [] });
  });

  describe('does not take the date of', () => {
    const findFrom = (other: Partial<LogEntry>, thread: Partial<Thread> = {}, own: Partial<LogEntry> = {}) =>
      find(
        [report('b#0', [deposit])],
        [stay],
        [entry('a', ARRIVAL, other), entry('b', LATER, own)],
        thread,
      );
    const nothing = { dates: [], refs: [] };

    it('another guest in the same room', () => {
      expect(findFrom({ guest: 'Bob Example' })).toEqual(nothing);
    });

    it('an unnamed guest in the same room', () => {
      expect(findFrom({ guest: null })).toEqual(nothing);
    });

    it('a guest in the same room when the issue names nobody', () => {
      expect(findFrom({}, { guest: null }, { guest: null })).toEqual(nothing);
    });

    it('the same guest in another room', () => {
      const elsewhere = { ...stay, rooms: ['101'] };
      const entries = [entry('a', ARRIVAL, { room: '101' }), entry('b', LATER)];

      expect(find([report('b#0', [deposit])], [elsewhere], entries)).toEqual(nothing);
    });

    it('a guest message', () => {
      expect(findFrom({ type: 'guest_message' })).toEqual(nothing);
    });

    it('an undated entry', () => {
      expect(findFrom({ origin: 'prose', instant: null })).toEqual(nothing);
    });
  });

  describe('length of stay', () => {
    it('counts only in a report that says the guest checked in', () => {
      const mentionedLater = report('a#0', [leaves('nights', '4')]);

      expect(find([unpaid], [mentionedLater], [entry('a', ARRIVAL), entry('b', LATER)]).refs).toEqual(['b']);
    });

    it('does not take the check-in from another report of the entry', () => {
      const reports = [report('a#0', [leaves('nights', '4')]), report('a#1', [checkIn])];

      expect(find([report('b#0')], reports, [entry('a', ARRIVAL), entry('b', LATER)])).toEqual({ dates: [], refs: [] });
    });
  });

  describe('two issues of an unnamed guest in one entry', () => {
    const prose = entry('p', LATER, { origin: 'prose', nightEnding: '2026-05-30', room: null, guest: null });
    const locked = report('p#0', [leaves('calendar', '05-30')]);

    it('share the departure date when they are about the same room', () => {
      expect(find([report('p#1', [deposit])], [locked], [prose], { guest: null })).toEqual({
        dates: ['2026-05-30'],
        refs: ['p'],
      });
    });

    it('do not share it when they are about different rooms', () => {
      const otherRoom = report('p#1', [deposit], { rooms: ['101'] });

      expect(find([otherRoom], [locked], [prose], { guest: null, rooms: ['101'] })).toEqual({ dates: [], refs: [] });
    });
  });

  it('still uses the date in a guest message for that message itself', () => {
    const message = entry('b', LATER, { type: 'guest_message' });

    expect(find([unpaid], [], [message]).refs).toEqual(['b']);
  });

  it('names each entry once, even with two dates in it', () => {
    const twice = report('b#0', [leaves('relative_day', '1'), leaves('calendar', '05-31')]);

    expect(find([twice], [], [entry('b', LATER)])).toEqual({
      dates: ['2026-05-30', '2026-05-31'],
      refs: ['b'],
    });
  });

  it('ignores other kinds of dates, such as planned work', () => {
    const repair = report('b#0', [makeFact({ kind: 'scheduled', date: { kind: 'weekday', value: 'saturday' } })]);

    expect(find([repair], [], [entry('b', LATER)])).toEqual({ dates: [], refs: [] });
  });
});

describe('hasLeftThisShift', () => {
  const leftOn = (loggedAt: string, date: DateExpression, morningDate: string) => {
    const own = report('b#0', [deposit, makeFact({ kind: 'departure', date })]);
    return hasLeftThisShift(
      { id: 'b#0', reports: [own], rooms: ['309'], guest: 'Ann Example', possiblyRelatedTo: [] },
      {
        reports: [own],
        entries: [entry('b', loggedAt)],
        window: shiftWindow(morningDate, TIMEZONE),
        timezone: TIMEZONE,
      },
    );
  };
  const today: DateExpression = { kind: 'relative_day', value: '0' };
  const beforeMidnight = '2026-05-29T23:40:00+08:00';

  it.each<[string, string, DateExpression, string, boolean]>([
    ['the guest left before midnight', beforeMidnight, today, '2026-05-30', true],
    ['the guest left the afternoon before', '2026-05-29T14:00:00+08:00', today, '2026-05-30', true],
    ['it is already the next morning', beforeMidnight, today, '2026-05-31', false],
    ['the guest leaves after the shift', beforeMidnight, { kind: 'relative_day', value: '2' }, '2026-05-30', false],
    ['the guest left before the shift began', '2026-05-29T06:00:00+08:00', today, '2026-05-30', false],
  ])('when %s', (_name, loggedAt, date, morningDate, expected) => {
    expect(leftOn(loggedAt, date, morningDate)).toBe(expected);
  });
});
