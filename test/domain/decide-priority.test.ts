import { describe, expect, it } from 'vitest';
import type { Thread } from '../../src/domain/build-threads.js';
import { computeState, type HandoverContext } from '../../src/domain/compute-state.js';
import { decidePriority } from '../../src/domain/decide-priority.js';
import { shiftWindow } from '../../src/domain/hotel-time.js';
import type { LogEntry } from '../../src/domain/normalize-entries.js';
import type { Report } from '../../src/domain/validate-extraction.js';
import type { Fact } from '../../src/schemas/extraction.js';
import { makeEntry, makeFact, makeReport } from '../fixtures/builders.js';

const TIMEZONE = '+08:00';
const MORNING = '2026-03-11';

interface Step {
  outcome?: Report['outcome'];
  facts?: Fact['kind'][];
  status?: LogEntry['status'];
  undated?: boolean;
  summary?: string;
}

// Each step is one entry with one report, an hour apart.
const decide = (
  steps: Step[],
  departureDates: string[] = [],
  morningDate = MORNING,
  hasLeftThisShift = false,
) => {
  const start = Date.parse('2026-03-10T20:00:00+08:00');
  const entries = steps.map(({ status = null, undated = false }, index) =>
    makeEntry({ id: `e${String(index)}`, instant: undated ? null : start + index * 3_600_000, status }),
  );
  const reports = steps.map(
    ({ outcome = 'open', facts = [], summary = 'Something happened.' }, index): Report => ({
      ...makeReport({ rooms: ['101'], outcome, summary, facts: facts.map((kind) => makeFact({ kind })) }),
      id: `e${String(index)}#0`,
      entryId: `e${String(index)}`,
    }),
  );
  const thread: Thread = { id: 'e0#0', reports, rooms: ['101'], guest: null, possiblyRelatedTo: [] };
  const context: HandoverContext = {
    reports, entries, window: shiftWindow(morningDate, TIMEZONE), timezone: TIMEZONE,
  };
  return decidePriority(thread, { state: computeState(thread, context), departureDates, hasLeftThisShift }, context);
};

describe('decidePriority', () => {
  describe('act', () => {
    it.each<[Fact['kind'], string]>([
      ['active_safety_risk', 'safety_risk'],
      ['legal_duty', 'legal_duty'],
      ['essential_locked', 'essential_locked'],
    ])('for %s, whatever the departure date', (kind, rule) => {
      expect(decide([{ facts: [kind] }])).toEqual({ priority: 'act', rule });
      expect(decide([{ facts: [kind] }], ['2026-03-01'])).toEqual({ priority: 'act', rule });
    });

    it.each<Fact['kind']>(['deposit', 'refund', 'invoice', 'stay_record'])(
      'for an unfinished %s when the guest leaves this morning',
      (kind) => {
        expect(decide([{ facts: [kind] }], [MORNING])).toEqual({ priority: 'act', rule: 'guest_leaving' });
      },
    );

    it('uses the first rule that matches', () => {
      const kinds: Fact['kind'][] = ['deposit', 'essential_locked', 'legal_duty', 'active_safety_risk'];

      expect(decide([{ facts: kinds }], [MORNING]).rule).toBe('safety_risk');
      expect(decide([{ facts: kinds.slice(0, 3) }], [MORNING]).rule).toBe('legal_duty');
      expect(decide([{ facts: kinds.slice(0, 2) }], [MORNING]).rule).toBe('essential_locked');
      expect(decide([{ facts: kinds.slice(0, 1) }], [MORNING]).rule).toBe('guest_leaving');
    });

    it('keeps the reason from an earlier report while the issue is open', () => {
      expect(decide([{ facts: ['essential_locked'] }, {}]).priority).toBe('act');
    });

    it('applies when the text says done but the status is still open', () => {
      expect(decide([{ outcome: 'resolved', status: 'open', facts: ['legal_duty'] }]).priority).toBe('act');
    });
  });

  describe('an unpaid deposit, day by day', () => {
    const deposit: Step[] = [{ facts: ['deposit'] }];

    it.each([
      ['the day before', ['2026-03-12'], 'pending'],
      ['the departure morning', ['2026-03-11'], 'act'],
      ['the first of two possible mornings', ['2026-03-11', '2026-03-12'], 'act'],
      ['the second of two possible mornings', ['2026-03-10', '2026-03-11'], 'act'],
      ['after both', ['2026-03-09', '2026-03-10'], 'pending'],
      ['no known departure', [], 'pending'],
    ])('%s', (_name, dates, priority) => {
      expect(decide(deposit, dates).priority).toBe(priority);
    });
  });

  describe('a guest who left before midnight', () => {
    it('makes unfinished business act, and nothing else', () => {
      const dayBefore = ['2026-03-10'];

      expect(decide([{ facts: ['deposit'] }], dayBefore, MORNING, true)).toEqual({
        priority: 'act', rule: 'guest_leaving',
      });
      expect(decide([{}], dayBefore, MORNING, true).priority).toBe('pending');
    });
  });

  describe('pending', () => {
    it('for any other open issue', () => {
      expect(decide([{}])).toEqual({ priority: 'pending', rule: 'open' });
    });

    it('for a name check or damage charge, even when the guest leaves this morning', () => {
      expect(decide([{}], [MORNING])).toEqual({ priority: 'pending', rule: 'open' });
    });

    it('for a large amount alone', () => {
      expect(decide([{ facts: ['refund'], summary: 'A refund of SGD 50000 is due.' }]).priority).toBe('pending');
    });

    it('for a note whose status is still open', () => {
      expect(decide([{ outcome: 'information', status: 'open' }]).priority).toBe('pending');
    });
  });

  describe('a guest who declined help', () => {
    it('is pending, in the same report or a later one', () => {
      expect(decide([{ facts: ['active_safety_risk', 'declined_help'] }]).priority).toBe('pending');
      expect(decide([{ facts: ['active_safety_risk'] }, { facts: ['declined_help'] }]).priority).toBe('pending');
    });

    it('is act again when a new risk is reported afterwards', () => {
      expect(decide([{ facts: ['declined_help'] }, { facts: ['active_safety_risk'] }]).priority).toBe('act');
    });
  });

  describe('fyi', () => {
    it.each<[string, Step[]]>([
      ['a resolved issue', [{ facts: ['legal_duty'] }, { outcome: 'resolved' }]],
      ['a finished routine event', [{ outcome: 'routine_done' }]],
      ['information', [{ outcome: 'information' }]],
    ])('for %s', (_name, steps) => {
      expect(decide(steps, [MORNING])).toEqual({ priority: 'fyi', rule: 'closed' });
    });

    it('for a minor issue that staff only assumed was fixed', () => {
      expect(decide([{ outcome: 'assumed_resolved' }])).toEqual({ priority: 'fyi', rule: 'assumed_resolved' });
    });
  });

  describe('a staff assumption', () => {
    it('does not lower an issue that another report calls open', () => {
      expect(decide([{}, { outcome: 'assumed_resolved' }]).priority).toBe('pending');
    });

    it('does not lower an act reason', () => {
      expect(decide([{ outcome: 'assumed_resolved', facts: ['legal_duty'] }]).priority).toBe('act');
    });
  });

  it('ignores a matter that a finished report mentions', () => {
    expect(decide([{ outcome: 'routine_done', facts: ['deposit'] }, {}], [MORNING]).priority).toBe('pending');
  });

  describe('undated entries', () => {
    it.each<Report['outcome']>(['resolved', 'information', 'assumed_resolved', 'open'])(
      'are never below pending when the text says %s',
      (outcome) => {
        expect(decide([{ outcome, undated: true }])).toEqual({ priority: 'pending', rule: 'open' });
      },
    );

    it('can still be act', () => {
      expect(decide([{ undated: true, facts: ['essential_locked'] }]).priority).toBe('act');
    });
  });
});
