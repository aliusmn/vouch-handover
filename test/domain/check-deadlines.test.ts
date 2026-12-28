import { describe, expect, it } from 'vitest';
import type { Thread } from '../../src/domain/build-threads.js';
import { checkDeadlines, GUEST_REPORTING } from '../../src/domain/check-deadlines.js';
import { shiftWindow } from '../../src/domain/hotel-time.js';
import type { LogEntry } from '../../src/domain/normalize-entries.js';
import type { Report } from '../../src/domain/validate-extraction.js';
import type { Fact } from '../../src/schemas/extraction.js';
import { makeEntry, makeFact, makeReport } from '../fixtures/builders.js';

const TIMEZONE = '+08:00';
const nothing = { sentences: [], refs: [] };

const entry = (id: string, at: string, room: string | null, guest: string | null, changes: Partial<LogEntry> = {}) =>
  makeEntry({ id, instant: Date.parse(at), room, guest, status: 'open', ...changes });
const report = (id: string, rooms: string[], facts: Fact[], changes: Partial<Report> = {}): Report => ({
  ...makeReport({ rooms, facts }),
  id: `${id}#0`,
  entryId: id,
  ...changes,
});
const checkIn = makeFact({ kind: 'check_in', quote: 'checked in' });
const duty = makeFact({ kind: 'legal_duty', quote: 'must report', value: GUEST_REPORTING });
const within = (hours: string) => makeFact({ kind: 'deadline_hours', quote: `within ${hours} hours`, value: hours });

// Ann checks in, her passport is not scanned, and a later entry adds room 207 and the deadline.
const arrival = entry('arrival', '2026-03-08T23:14:00+08:00', '204', 'Ann Example', { status: 'resolved' });
const missed = entry('missed', '2026-03-09T00:35:00+08:00', '204', 'Ann Example');
const backlog = entry('backlog', '2026-03-11T00:25:00+08:00', null, null);
const arrivalReport = report('arrival', ['204'], [checkIn], { outcome: 'routine_done' });
const missedReport = report('missed', ['204'], [duty]);
const backlogReport = report('backlog', ['204', '207'], [duty, within('48')]);

const check = (
  threadReports: Report[],
  entries: LogEntry[],
  { otherReports = [arrivalReport], morningDate = '2026-03-11' } = {},
) => {
  const thread: Thread = {
    id: threadReports[0]?.id ?? '',
    reports: threadReports,
    rooms: [...new Set(threadReports.flatMap(({ rooms }) => rooms))],
    guest: null,
    possiblyRelatedTo: [],
  };
  return checkDeadlines(thread, {
    reports: [...otherReports, ...threadReports],
    entries,
    window: shiftWindow(morningDate, TIMEZONE),
    timezone: TIMEZONE,
  });
};

const PASSED =
  'Room 204 checked in on 8 Mar 2026, 23:14, so its 48-hour deadline passed on 10 Mar 2026, 23:14.';
const UNKNOWN_207 = 'The log does not show when the guest in room 207 checked in, so that deadline is unknown.';

describe('checkDeadlines', () => {
  it('says which room is past the deadline and which cannot be checked', () => {
    expect(check([missedReport, backlogReport], [arrival, missed, backlog])).toEqual({
      sentences: [PASSED, UNKNOWN_207],
      refs: ['arrival'],
    });
  });

  it('says when a deadline is still ahead', () => {
    const early = report('missed', ['204'], [duty, within('48')]);

    expect(check([early], [arrival, missed], { morningDate: '2026-03-09' }).sentences).toEqual([
      'Room 204 checked in on 8 Mar 2026, 23:14, so its 48-hour deadline is 10 Mar 2026, 23:14.',
    ]);
  });

  it('does not call a deadline passed at that exact moment', () => {
    const early = report('missed', ['204'], [duty, within('24')]);
    const atSeven = { ...arrival, instant: Date.parse('2026-03-08T07:00:00+08:00') };

    expect(check([early], [atSeven, missed], { morningDate: '2026-03-09' }).sentences[0]).toMatch(/ is 9 Mar 2026, 07:00\.$/);
  });

  it('names several unknown rooms in one sentence', () => {
    const three = report('backlog', ['207', '210', '211'], [duty, within('48')]);

    expect(check([three], [backlog], { otherReports: [] })).toEqual({
      sentences: [
        'The log does not show when the guests in rooms 207, 210 and 211 checked in, so those deadlines are unknown.',
      ],
      refs: [],
    });
  });

  describe('gives nothing', () => {
    it('when no entry states a deadline', () => {
      expect(check([missedReport], [arrival, missed])).toEqual(nothing);
    });

    it('when the duty is not about reporting guests, because its deadline does not start at check-in', () => {
      const inspection = makeFact({ kind: 'legal_duty', quote: 'inspection', value: 'fire_inspection' });

      expect(check([report('missed', ['204'], [inspection, within('48')])], [arrival, missed])).toEqual(nothing);
    });

    it('when the duty is finished', () => {
      const done = report('done', [], [duty], { outcome: 'resolved' });
      const doneEntry = entry('done', '2026-03-11T03:00:00+08:00', null, null, { status: 'resolved' });

      expect(check([missedReport, backlogReport, done], [arrival, missed, backlog, doneEntry])).toEqual(nothing);
    });
  });

  it('leaves out a room that is already done', () => {
    const done = report('done', ['204'], [duty], { outcome: 'resolved' });
    const doneEntry = entry('done', '2026-03-11T03:00:00+08:00', '204', null, { status: 'resolved' });

    expect(check([missedReport, backlogReport, done], [arrival, missed, backlog, doneEntry])).toEqual({
      sentences: [UNKNOWN_207],
      refs: [],
    });
  });

  describe('does not use the check-in of', () => {
    const unknown = 'The log does not show when the guest in room 204 checked in, so that deadline is unknown.';
    const stated = report('missed', ['204'], [duty, within('48')]);
    const withArrival = (changes: Partial<LogEntry>, own: Partial<LogEntry> = {}) =>
      check([stated], [{ ...arrival, ...changes }, { ...missed, ...own }]);

    it.each<[string, Partial<LogEntry>, Partial<LogEntry>]>([
      ['another guest', { guest: 'Bob Example' }, {}],
      ['an unnamed guest', { guest: null }, {}],
      ['a named guest when the duty names nobody', {}, { guest: null }],
      ['a guest who arrived after the duty was logged', { instant: Date.parse('2026-03-10T01:00:00+08:00') }, {}],
      ['a prose entry, which has no clock time', { origin: 'prose', nightEnding: '2026-03-09' }, {}],
      ['a guest message', { type: 'guest_message' }, {}],
    ])('%s', (_name, arrivalChanges, ownChanges) => {
      expect(withArrival(arrivalChanges, ownChanges)).toEqual({ sentences: [unknown], refs: [] });
    });
  });

  it('uses the latest check-in when a guest came back', () => {
    const firstStay = entry('first', '2026-03-01T20:00:00+08:00', '204', 'Ann Example');
    const firstReport = report('first', ['204'], [checkIn], { outcome: 'routine_done' });
    const result = check([missedReport, backlogReport], [firstStay, arrival, missed, backlog], {
      otherReports: [firstReport, arrivalReport],
    });

    expect(result).toEqual({ sentences: [PASSED, UNKNOWN_207], refs: ['arrival'] });
  });

  it('uses the check-in of the new guest after the room was done for an earlier one', () => {
    const done = report('done', ['204'], [duty], { outcome: 'resolved' });
    const doneEntry = entry('done', '2026-03-12T01:00:00+08:00', '204', 'Ann Example', { status: 'resolved' });
    const bobArrival = entry('bob-in', '2026-03-17T22:00:00+08:00', '204', 'Bob Example', { status: 'resolved' });
    const bobMissed = entry('bob-missed', '2026-03-17T23:00:00+08:00', '204', 'Bob Example');
    const result = check(
      [missedReport, backlogReport, done, report('bob-missed', ['204'], [duty])],
      [arrival, missed, backlog, doneEntry, bobArrival, bobMissed],
      {
        otherReports: [arrivalReport, report('bob-in', ['204'], [checkIn], { outcome: 'routine_done' })],
        morningDate: '2026-03-18',
      },
    );

    expect(result).toEqual({
      sentences: [
        'Room 204 checked in on 17 Mar 2026, 22:00, so its 48-hour deadline is 19 Mar 2026, 22:00.',
        UNKNOWN_207,
      ],
      refs: ['bob-in'],
    });
  });

  it('keeps the check-in when the text says done but the status is still open', () => {
    const claimed = report('claimed', ['204'], [duty], { outcome: 'resolved' });
    const claimedEntry = entry('claimed', '2026-03-11T03:00:00+08:00', '204', null, { status: 'open' });
    const result = check([missedReport, backlogReport, claimed], [arrival, missed, backlog, claimedEntry]);

    expect(result.sentences).toEqual([PASSED, UNKNOWN_207]);
  });

  it('recognises the duty whatever the capitals', () => {
    const written = makeFact({ kind: 'legal_duty', quote: 'must report', value: 'Guest_Reporting' });

    expect(check([report('missed', ['204'], [written, within('48')])], [arrival, missed]).sentences).toEqual([PASSED]);
  });

  it('uses a check-in logged in the same entry, even without a name', () => {
    const own = entry('own', '2026-03-08T23:14:00+08:00', '204', null);
    const both = report('own', ['204'], [checkIn, duty, within('48')]);

    expect(check([both], [own], { otherReports: [] })).toEqual({ sentences: [PASSED], refs: ['own'] });
  });

  it('uses the deadline that was stated last', () => {
    const corrected = report('later', ['204'], [duty, within('24')]);
    const later = entry('later', '2026-03-11T02:00:00+08:00', '204', 'Ann Example');
    const stated = report('missed', ['204'], [duty, within('48')]);

    expect(check([stated, corrected], [arrival, missed, later]).sentences).toEqual([
      'Room 204 checked in on 8 Mar 2026, 23:14, so its 24-hour deadline passed on 9 Mar 2026, 23:14.',
    ]);
  });
});
