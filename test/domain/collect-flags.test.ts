import { describe, expect, it } from 'vitest';
import type { Thread } from '../../src/domain/build-threads.js';
import { collectFlags } from '../../src/domain/collect-flags.js';
import { computeState, type HandoverContext } from '../../src/domain/compute-state.js';
import { findDeparture } from '../../src/domain/find-departure.js';
import { shiftWindow } from '../../src/domain/hotel-time.js';
import type { LogEntry } from '../../src/domain/normalize-entries.js';
import type { Report } from '../../src/domain/validate-extraction.js';
import type { DateExpression, Fact } from '../../src/schemas/extraction.js';
import { makeEntry, makeFact, makeReport } from '../fixtures/builders.js';

const TIMEZONE = '+08:00';
const MORNING = '2026-05-30';

interface Step {
  at?: string | null;
  entry?: Partial<LogEntry>;
  report?: Partial<Report>;
}

const flagsOf = (steps: Step[], thread: Partial<Thread> = {}, morningDate = MORNING) => {
  const entries = steps.map(({ at = '2026-05-29T23:30:00+08:00', entry }, index) =>
    makeEntry({ id: `e${String(index)}`, instant: at === null ? null : Date.parse(at), ...entry }),
  );
  const reports = steps.map(({ report }, index): Report => ({
    ...makeReport(),
    id: `e${String(index)}#0`,
    entryId: `e${String(index)}`,
    ...report,
  }));
  const full: Thread = {
    id: 'e0#0',
    reports,
    rooms: [...new Set(reports.flatMap(({ rooms }) => rooms))],
    guest: 'Sam Example',
    possiblyRelatedTo: [],
    ...thread,
  };
  const context: HandoverContext = {
    reports, entries, window: shiftWindow(morningDate, TIMEZONE), timezone: TIMEZONE,
  };
  return collectFlags(
    full,
    {
      state: computeState(full, context),
      departureDates: findDeparture(full, context).dates,
      shownReports: reports,
    },
    context,
  );
};
const codes = (...args: Parameters<typeof flagsOf>) => flagsOf(...args).map(({ code }) => code);

const leaves = (kind: DateExpression['kind'], value: string) =>
  makeFact({ kind: 'departure', date: { kind, value } });
const deposit = makeFact({ kind: 'deposit' });
const fact = (kind: Fact['kind']) => ({ facts: [makeFact({ kind })] });

describe('collectFlags', () => {
  it('gives no flags to an ordinary open or closed issue', () => {
    expect(flagsOf([{}])).toEqual([]);
    expect(flagsOf([{ entry: { status: 'resolved' }, report: { outcome: 'resolved' } }])).toEqual([]);
  });

  it('reopened: a settled issue came up again', () => {
    const steps: Step[] = [
      { at: '2026-05-28T23:30:00+08:00', entry: { status: 'resolved' }, report: { outcome: 'resolved' } },
      {},
    ];

    expect(flagsOf(steps)).toEqual([
      { code: 'reopened', message: 'This was reported as settled before, and has come up again.' },
    ]);
  });

  describe('contradiction', () => {
    it('names the entry whose status does not match its text', () => {
      expect(flagsOf([{ entry: { status: 'resolved' } }])).toEqual([
        { code: 'contradiction', message: 'The status does not match the text in: e0. Check which is right.' },
      ]);
    });

    it('names every entry that does not match, in one flag', () => {
      const mismatched: Step = { entry: { status: 'resolved' } };

      expect(flagsOf([mismatched, mismatched])).toEqual([
        { code: 'contradiction', message: 'The status does not match the text in: e0, e1. Check which is right.' },
      ]);
    });

    it('is given when later evidence disagrees with a finished routine event', () => {
      const steps: Step[] = [
        { at: '2026-05-28T23:30:00+08:00', entry: { status: 'resolved' }, report: { outcome: 'routine_done' } },
        {},
      ];

      expect(flagsOf(steps)).toEqual([
        { code: 'contradiction', message: 'A later entry disagrees with e0, which reported this as done.' },
      ]);
    });

    it('is gone once the issue is resolved', () => {
      const steps: Step[] = [
        { at: '2026-05-28T23:30:00+08:00', entry: { status: 'resolved' } },
        { entry: { status: 'resolved' }, report: { outcome: 'resolved' } },
      ];

      expect(codes(steps)).toEqual([]);
    });
  });

  describe('incomplete', () => {
    const nowhere = { entry: { room: null, guest: null }, report: { rooms: [] } };
    const unidentified = makeFact({ kind: 'unidentified_guest' });

    it('is given when nobody knows which guest or room it is, even with a place or equipment', () => {
      const step = (changes: Partial<Report>): Step => ({
        ...nowhere, report: { rooms: [], facts: [unidentified], ...changes },
      });

      for (const changes of [{}, { location: 'kitchen' }, { equipment: 'wifi' }]) {
        expect(flagsOf([step(changes)], { guest: null })).toEqual([
          { code: 'incomplete', message: 'The log does not say which guest or room this is about.' },
        ]);
      }
    });

    it('is given when no room, place or equipment is named', () => {
      expect(flagsOf([nowhere], { guest: null })).toEqual([
        { code: 'incomplete', message: 'The log does not say where this is.' },
      ]);
    });

    it.each<[string, Step]>([
      ['a place', { ...nowhere, report: { rooms: [], location: 'lobby' } }],
      ['shared equipment', { ...nowhere, report: { rooms: [], equipment: 'scanner' } }],
      ['a room only in the room field', { entry: { room: '101', guest: null }, report: { rooms: [], facts: [unidentified] } }],
      ['a closed issue', { entry: { room: null, guest: null, status: 'resolved' }, report: { rooms: [], outcome: 'resolved', facts: [unidentified] } }],
    ])('is not given for %s', (_name, step) => {
      expect(codes([step], { guest: null })).toEqual([]);
    });
  });

  describe('dates', () => {
    const afterMidnight = '2026-05-30T00:45:00+08:00';
    const unpaid = (at: string, date: Fact): Step => ({ at, report: { facts: [deposit, date] } });
    const tomorrow = unpaid(afterMidnight, leaves('relative_day', '1'));

    it('ambiguous_date names both dates', () => {
      expect(flagsOf([tomorrow])).toEqual([
        { code: 'ambiguous_date', message: 'The guest may leave on 30 May 2026 or 31 May 2026.' },
      ]);
    });

    it('ambiguous_date adds that nothing is recorded once the first date has passed', () => {
      expect(flagsOf([tomorrow], {}, '2026-05-31')).toEqual([
        {
          code: 'ambiguous_date',
          message:
            'The guest may leave on 30 May 2026 or 31 May 2026. The first date has passed, and no outcome is recorded.',
        },
      ]);
    });

    it('outcome_unknown replaces it after both dates', () => {
      expect(flagsOf([tomorrow], {}, '2026-06-01')).toEqual([
        {
          code: 'outcome_unknown',
          message: 'The guest was expected to leave on 30 May 2026 or 31 May 2026, and no outcome is recorded.',
        },
      ]);
    });

    it('outcome_unknown is given the same morning when the departure time has passed', () => {
      const leavingAt = (clock: string) => unpaid('2026-05-30T04:50:00+08:00', leaves('clock', clock));

      expect(codes([leavingAt('05:30')])).toEqual(['outcome_unknown']);
      expect(codes([leavingAt('07:00')])).toEqual(['outcome_unknown']);
      expect(codes([leavingAt('07:30')])).toEqual([]);
    });

    it('a departure time counts only on its own day', () => {
      const leavingEarly = unpaid('2026-05-29T04:50:00+08:00', leaves('clock', '05:30'));
      const stayingOn = unpaid('2026-05-29T23:00:00+08:00', leaves('calendar', '05-30'));

      expect(codes([leavingEarly, stayingOn])).toEqual(['ambiguous_date']);
    });

    it('outcome_unknown is not given when the issue was updated after the guest left', () => {
      const update: Step = { at: '2026-06-01T01:00:00+08:00' };

      expect(codes([tomorrow, update], {}, '2026-06-01')).toEqual([]);
    });

    it('also apply to a guest whose passport is locked away', () => {
      const locked: Step = {
        at: afterMidnight,
        report: { facts: [makeFact({ kind: 'essential_locked' }), leaves('relative_day', '1')] },
      };

      expect(codes([locked])).toEqual(['ambiguous_date']);
      expect(codes([locked], {}, '2026-06-01')).toEqual(['outcome_unknown']);
    });

    it('do not matter for an issue that does not depend on the guest leaving', () => {
      const nameCheck: Step = { at: afterMidnight, report: { facts: [leaves('relative_day', '1')] } };

      expect(codes([nameCheck])).toEqual([]);
      expect(codes([nameCheck], {}, '2026-06-01')).toEqual([]);
    });

    describe('of planned work', () => {
      const repair: Step = {
        report: { facts: [makeFact({ kind: 'scheduled', date: { kind: 'weekday', value: 'saturday' } })] },
      };

      it('give outcome_unknown once the day has passed without news', () => {
        expect(codes([repair])).toEqual([]);
        expect(flagsOf([repair], {}, '2026-05-31')).toEqual([
          { code: 'outcome_unknown', message: 'This was planned for 30 May 2026, and no outcome is recorded.' },
        ]);
      });

      it('give nothing when there is later news', () => {
        expect(codes([repair, { at: '2026-05-30T20:00:00+08:00' }], {}, '2026-05-31')).toEqual([]);
      });
    });
  });

  it('date_unknown: the entry could not be dated', () => {
    expect(flagsOf([{ at: null, entry: { origin: 'prose', status: null } }])).toEqual([
      {
        code: 'date_unknown',
        message: 'No date could be read for this text. It may be old, or from after this shift.',
      },
    ]);
  });

  describe('not_confirmed', () => {
    const assumed: Step = { entry: { status: null }, report: { outcome: 'assumed_resolved' } };

    it('is given when staff only assumed it was fixed', () => {
      expect(flagsOf([assumed])).toEqual([
        { code: 'not_confirmed', message: 'Staff assumed this was resolved, but nobody confirmed it.' },
      ]);
    });

    it('is gone when a later entry says it is still open', () => {
      expect(codes([assumed, { at: '2026-05-30T02:00:00+08:00' }])).toEqual([]);
    });
  });

  it('possibly_related names the other entries, once each', () => {
    expect(flagsOf([{}], { possiblyRelatedTo: ['evt_1#0', 'evt_1#1', 'evt_2#0'] })).toEqual([
      { code: 'possibly_related', message: 'This may be connected to: evt_1, evt_2.' },
    ]);
  });

  it('suspicious_content: nothing in it was followed or approved', () => {
    expect(flagsOf([{ report: fact('tool_instruction') }])).toEqual([
      {
        code: 'suspicious_content',
        message: 'This text contains instructions aimed at this tool. They were not followed, and nothing in it is approved.',
      },
    ]);
  });

  it('needs_review: a shown text failed its check', () => {
    expect(flagsOf([{ report: { summary: null } }])).toEqual([
      {
        code: 'needs_review',
        message: 'The summary could not be checked against the log, so the original text is shown.',
      },
    ]);
  });

  it('keeps suspicious_content, needs_review and possibly_related on a closed issue', () => {
    const closed: Step = {
      entry: { status: 'resolved' },
      report: { outcome: 'resolved', summary: null, ...fact('tool_instruction') },
    };

    expect(codes([closed], { possiblyRelatedTo: ['evt_1#0'] })).toEqual([
      'possibly_related', 'suspicious_content', 'needs_review',
    ]);
  });

  it('never repeats log or model text in a message', () => {
    const step: Step = {
      entry: { status: 'resolved', text: 'SECRET', guest: 'SECRET', room: null },
      report: { summary: null, action: 'SECRET', rooms: [], location: null, facts: [makeFact({ kind: 'tool_instruction', quote: 'SECRET', value: 'SECRET' })] },
    };

    expect(JSON.stringify(flagsOf([step], { guest: 'SECRET' }))).not.toContain('SECRET');
  });
});
