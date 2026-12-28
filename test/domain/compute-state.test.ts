import { describe, expect, it } from 'vitest';
import type { Thread } from '../../src/domain/build-threads.js';
import { computeState, effectiveOutcome } from '../../src/domain/compute-state.js';
import { shiftWindow } from '../../src/domain/hotel-time.js';
import type { LogEntry } from '../../src/domain/normalize-entries.js';
import type { Report } from '../../src/domain/validate-extraction.js';
import { makeEntry, makeReport } from '../fixtures/builders.js';

type Outcome = Report['outcome'];
type Status = LogEntry['status'];

const TIMEZONE = '+08:00';
const MONDAY = '2026-03-09T23:30:00+08:00';
const TUESDAY = '2026-03-10T23:30:00+08:00';
const LATE_TUESDAY = '2026-03-11T02:00:00+08:00';
const TUESDAY_MORNING = '2026-03-10';
const WEDNESDAY_MORNING = '2026-03-11';
const THURSDAY_MORNING = '2026-03-12';

const report = (outcome: Outcome, changes: Partial<Report> = {}): Report => ({
  ...makeReport({ rooms: [] }),
  outcome,
  id: 'e1#0',
  entryId: 'e1',
  ...changes,
});

describe('effectiveOutcome', () => {
  const evaluate = (status: Status, outcome: Outcome, ...siblings: Outcome[]) => {
    const own = report(outcome);
    const others = siblings.map((other, index) => report(other, { id: `e1#${String(index + 1)}` }));
    return effectiveOutcome(own, makeEntry({ status }), [own, ...others]);
  };
  const open = { isOpen: true, conflictsWithStatus: false };
  const closed = { isOpen: false, conflictsWithStatus: false };
  const contradiction = { isOpen: true, conflictsWithStatus: true };

  it.each<[Status, Outcome, object]>([
    ['open', 'open', open],
    ['open', 'information', open],
    ['open', 'assumed_resolved', open],
    ['open', 'resolved', contradiction],
    ['open', 'routine_done', contradiction],
    ['resolved', 'open', contradiction],
    ['resolved', 'resolved', closed],
    ['resolved', 'routine_done', closed],
    ['resolved', 'information', closed],
    ['resolved', 'assumed_resolved', open],
    [null, 'open', open],
    [null, 'assumed_resolved', open],
    [null, 'resolved', closed],
    [null, 'routine_done', closed],
    [null, 'information', closed],
  ])('status %s with outcome %s', (status, outcome, expected) => {
    expect(evaluate(status, outcome)).toEqual(expected);
  });

  describe('when one entry holds finished and outstanding work', () => {
    it.each<Outcome>(['resolved', 'routine_done', 'information'])(
      'an open status applies only to the outstanding part, not to %s',
      (finished) => {
        expect(evaluate('open', finished, 'open')).toEqual(closed);
        expect(evaluate('open', 'open', finished)).toEqual(open);
      },
    );

    it('a resolved status contradicts only the outstanding part', () => {
      expect(evaluate('resolved', 'open', 'resolved')).toEqual(contradiction);
      expect(evaluate('resolved', 'resolved', 'open')).toEqual(closed);
    });
  });
});

describe('computeState', () => {
  // Each step is one entry with one report. The status follows from the outcome unless it is given.
  interface Step {
    at: string | null;
    outcome: Outcome;
    status?: Status;
    rooms?: string[];
  }

  const stateOn = (morningDate: string, ...steps: Step[]) => {
    const entries = steps.map(({ at, status = null }, index) =>
      makeEntry({ id: `e${String(index)}`, instant: at === null ? null : Date.parse(at), status }),
    );
    const reports = steps.map(({ outcome, rooms = [] }, index) =>
      report(outcome, { id: `e${String(index)}#0`, entryId: `e${String(index)}`, rooms }),
    );
    const thread: Thread = { id: 'e0#0', reports, rooms: [], guest: null, possiblyRelatedTo: [] };
    return computeState(thread, {
      reports,
      entries,
      window: shiftWindow(morningDate, TIMEZONE),
      timezone: TIMEZONE,
    });
  };

  const reported: Step = { at: MONDAY, outcome: 'open' };

  it('goes through the states of one issue, morning by morning', () => {
    const fixed: Step = { at: TUESDAY, outcome: 'resolved' };

    expect(stateOn(TUESDAY_MORNING, reported)).toMatchObject({ state: 'new_tonight', isOpen: true });
    expect(stateOn(WEDNESDAY_MORNING, reported)).toMatchObject({ state: 'still_open', isOpen: true });
    expect(stateOn(WEDNESDAY_MORNING, reported, fixed)).toMatchObject({ state: 'newly_resolved', isOpen: false });
    expect(stateOn(THURSDAY_MORNING, reported, fixed)).toMatchObject({ state: 'resolved_earlier', isOpen: false });
  });

  it('calls an issue opened and closed in one shift new, and closed', () => {
    const steps: Step[] = [{ at: TUESDAY, outcome: 'open' }, { at: LATE_TUESDAY, outcome: 'resolved' }];

    expect(stateOn(WEDNESDAY_MORNING, ...steps)).toMatchObject({ state: 'new_tonight', isOpen: false });
    expect(stateOn(THURSDAY_MORNING, ...steps)).toMatchObject({ state: 'resolved_earlier' });
  });

  it.each<Outcome>(['resolved', 'routine_done', 'information'])(
    'calls a single %s report new tonight, then resolved earlier',
    (outcome) => {
      const step: Step = { at: TUESDAY, outcome };

      expect(stateOn(WEDNESDAY_MORNING, step)).toMatchObject({ state: 'new_tonight', isOpen: false });
      expect(stateOn(THURSDAY_MORNING, step)).toMatchObject({ state: 'resolved_earlier', isOpen: false });
    },
  );

  it('never lets an old open issue expire', () => {
    expect(stateOn('2027-03-11', reported)).toMatchObject({ state: 'still_open', isOpen: true });
  });

  describe('reopening', () => {
    const settled: Step = { at: MONDAY, outcome: 'resolved' };
    const disputed: Step = { at: TUESDAY, outcome: 'open' };

    it('makes a settled issue new tonight, and keeps the mark on later mornings', () => {
      expect(stateOn(WEDNESDAY_MORNING, reported, settled, disputed)).toMatchObject({
        state: 'new_tonight', isOpen: true, reopened: true,
      });
      expect(stateOn(THURSDAY_MORNING, reported, settled, disputed)).toMatchObject({
        state: 'still_open', isOpen: true, reopened: true,
      });
    });

    it('also applies to an issue that was first logged as already settled', () => {
      expect(stateOn(WEDNESDAY_MORNING, settled, disputed)).toMatchObject({ reopened: true });
    });

    it('drops the mark once the issue is resolved again', () => {
      const steps = [reported, settled, disputed, { at: LATE_TUESDAY, outcome: 'resolved' } as Step];

      expect(stateOn(WEDNESDAY_MORNING, ...steps)).toMatchObject({ state: 'new_tonight', isOpen: false, reopened: false });
    });

    it.each<Outcome>(['routine_done', 'information'])(
      'does not apply after a %s report, and counts from the first problem',
      (outcome) => {
        const steps: Step[] = [{ at: MONDAY, outcome }, { at: TUESDAY, outcome: 'open' }];

        expect(stateOn(WEDNESDAY_MORNING, ...steps)).toMatchObject({ state: 'new_tonight', reopened: false });
        expect(stateOn(THURSDAY_MORNING, ...steps)).toMatchObject({ state: 'still_open', reopened: false });
      },
    );
  });

  describe('what does not close an issue', () => {
    it.each<[string, Step]>([
      ['a staff assumption', { at: TUESDAY, outcome: 'assumed_resolved' }],
      ['an information note', { at: TUESDAY, outcome: 'information' }],
      ['a fix whose status is still open', { at: TUESDAY, outcome: 'resolved', status: 'open' }],
      ['a resolved status on text that is still open', { at: TUESDAY, outcome: 'open', status: 'resolved' }],
    ])('%s', (_name, step) => {
      expect(stateOn(WEDNESDAY_MORNING, reported, step)).toMatchObject({
        state: 'still_open', isOpen: true, reopened: false,
      });
    });
  });

  describe('several rooms', () => {
    const three: Step = { at: MONDAY, outcome: 'open', rooms: ['204', '207', '210'] };

    it('stays open until every room is done', () => {
      const one: Step = { at: TUESDAY, outcome: 'resolved', rooms: ['204'] };
      const rest: Step = { at: LATE_TUESDAY, outcome: 'resolved', rooms: ['207', '210'] };

      expect(stateOn(WEDNESDAY_MORNING, three, one)).toMatchObject({ state: 'still_open', isOpen: true });
      expect(stateOn(WEDNESDAY_MORNING, three, one, rest)).toMatchObject({ state: 'newly_resolved', isOpen: false });
    });

    it('is closed by a fix that names no room', () => {
      expect(stateOn(WEDNESDAY_MORNING, three, { at: TUESDAY, outcome: 'resolved' })).toMatchObject({ isOpen: false });
    });

    it('is closed by a fix that names a room the first report left out', () => {
      const fix: Step = { at: TUESDAY, outcome: 'resolved', rooms: ['215'] };

      expect(stateOn(WEDNESDAY_MORNING, reported, fix)).toMatchObject({ isOpen: false });
    });
  });

  describe('undated entries', () => {
    it.each<Outcome>(['open', 'resolved', 'information'])('stay open when the text says %s', (outcome) => {
      expect(stateOn(WEDNESDAY_MORNING, { at: null, outcome })).toEqual({
        state: 'still_open', isOpen: true, reopened: false, lastUpdated: null,
      });
    });
  });

  it('uses only the status of the entry a report came from', () => {
    const entry = makeEntry({ id: 'e1', instant: Date.parse(TUESDAY), status: 'open' });
    const finished = report('resolved', { id: 'e1#0' });
    const outstanding = report('open', { id: 'e1#1' });
    const context = {
      reports: [finished, outstanding],
      entries: [entry],
      window: shiftWindow(WEDNESDAY_MORNING, TIMEZONE),
      timezone: TIMEZONE,
    };
    const threadOf = (own: Report): Thread => ({
      id: own.id, reports: [own], rooms: [], guest: null, possiblyRelatedTo: [],
    });

    expect(computeState(threadOf(finished), context)).toMatchObject({ isOpen: false });
    expect(computeState(threadOf(outstanding), context)).toMatchObject({ isOpen: true });
  });

  it('gives the hotel date of the last update, whatever it said', () => {
    const note: Step = { at: LATE_TUESDAY, outcome: 'information' };

    expect(stateOn(WEDNESDAY_MORNING, reported).lastUpdated).toBe('2026-03-09');
    expect(stateOn(WEDNESDAY_MORNING, reported, note).lastUpdated).toBe('2026-03-11');
  });
});
