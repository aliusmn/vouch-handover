import { describe, expect, it } from 'vitest';
import type { ExtractedReport, Extraction } from '../../src/schemas/extraction.js';
import type { HandoverRequest } from '../../src/schemas/handover-request.js';
import { assembleHandover } from '../../src/domain/assemble-handover.js';
import { normalizeEntries } from '../../src/domain/normalize-entries.js';
import { validateExtraction } from '../../src/domain/validate-extraction.js';
import { assemble, assembleSample } from '../fixtures/assemble.js';
import { makeFact, makeReport } from '../fixtures/builders.js';

type HotelEvent = HandoverRequest['events'][number];

const event = (id: string, changes: Partial<HotelEvent> = {}): HotelEvent => ({
  id,
  timestamp: '2026-03-10T23:30:00+08:00',
  type: 'note',
  room: '101',
  guest: null,
  description: 'Tap dripping in 101.',
  status: 'pending',
  ...changes,
});
const run = (
  events: HotelEvent[],
  reports: Record<string, Partial<ExtractedReport>[]>,
  { links = [], proseText = '' }: { links?: Extraction['links']; proseText?: string } = {},
) =>
  assemble(
    {
      hotel: { id: 'h1', name: 'Test Hotel', timezone: '+08:00' },
      events, proseText, morningDate: '2026-03-11',
    },
    () => ({
      entries: Object.entries(reports).map(([entryId, own]) => ({ entryId, reports: own.map(makeReport) })),
      links,
    }),
  );

describe('item text', () => {
  const only = (...args: Parameters<typeof run>) => run(...args).handover.items[0];

  it('is the summary when it names the room', () => {
    expect(only([event('e1')], { e1: [{}] })?.text).toBe('The tap in room 101 is dripping.');
  });

  it('starts with the room when the summary does not name it', () => {
    expect(only([event('e1')], { e1: [{ summary: 'The tap is dripping.' }] })?.text).toBe(
      'Room 101: The tap is dripping.',
    );
  });

  it('uses the latest report, and earlier ones only for rooms it does not cover', () => {
    const later = '2026-03-11T01:00:00+08:00';
    const latest = '2026-03-11T02:00:00+08:00';
    const duty = { facts: [makeFact({ kind: 'legal_duty', quote: 'Scan', value: 'guest_reporting' })], outcomeQuote: 'Scan' };
    const item = only(
      [
        event('e1', { description: 'Scan 101.' }),
        event('e2', { description: 'Scan 101 and 102.', timestamp: later }),
        event('e3', { description: 'Scan 103.', timestamp: latest }),
      ],
      {
        e1: [{ ...duty, rooms: ['101'], summary: 'First: scan 101.' }],
        e2: [{ ...duty, rooms: ['101', '102'], summary: 'Second: scan 101 and 102.' }],
        e3: [{ ...duty, rooms: ['103'], summary: 'Third: scan 103.' }],
      },
    );

    expect(item?.refs).toEqual(['e1', 'e2', 'e3']);
    expect(item?.text).toBe('Second: scan 101 and 102. Third: scan 103.');
  });

  it('keeps the open problem in view when the latest report is only a note', () => {
    const item = only(
      [event('e1'), event('e2', { timestamp: '2026-03-11T01:00:00+08:00', description: 'Vendor called for 101.', status: 'resolved' })],
      { e1: [{}], e2: [{ outcome: 'information', outcomeQuote: 'Vendor called', summary: 'The vendor was called for room 101.' }] },
      { links: [{ fromEntryId: 'e2', fromReport: 0, toEntryId: 'e1', toReport: 0 }] },
    );

    expect(item?.text).toBe('The tap in room 101 is dripping. The vendor was called for room 101.');
  });
});

describe('text of a closed issue', () => {
  it('tells how it ended, not what was wrong before', () => {
    const { handover } = assembleSample('2026-05-30');
    const scanner = handover.items.find(({ state }) => state === 'newly_resolved');
    const leak = handover.items.find(({ refs }) => refs.includes('evt_0013'));

    expect(scanner?.text).toBe('The immigration scanner is back online.');
    expect(leak?.text).toMatch(/^Building management fixed/);
  });
});

describe('the reason for a departure', () => {
  const unpaid = (departure: string) => ({
    outcomeQuote: 'No deposit',
    summary: 'No deposit was paid.',
    facts: [
      makeFact({ kind: 'deposit', quote: 'No deposit' }),
      makeFact({ quote: 'leaves', date: { kind: 'calendar', value: departure } }),
    ],
  });
  const textFor = (departure: string) =>
    run([event('e1', { description: 'No deposit. Guest leaves soon.' })], { e1: [unpaid(departure)] }).handover.items[0]?.text;

  it('is given when the guest leaves this morning, and only then', () => {
    expect(textFor('03-11')).toBe('Room 101: No deposit was paid. The guest is due to leave on 11 Mar 2026.');
    expect(textFor('03-12')).toBe('Room 101: No deposit was paid.');
  });

  it('is left to the flag when there is one', () => {
    const { handover } = assembleSample('2026-05-29');
    const refund = handover.items.find(({ refs }) => refs.includes('evt_0017'));

    expect(refund?.text).not.toContain('due to leave');
    expect(refund?.flags[0]?.message).toContain('expected to leave on 29 May 2026');
  });
});

describe('action', () => {
  const action = 'Call the plumber.';
  const linked = [{ fromEntryId: 'e2', fromReport: 0, toEntryId: 'e1', toReport: 0 }];
  const second = event('e2', { timestamp: '2026-03-11T01:00:00+08:00' });

  it('comes from the latest report', () => {
    expect(run([event('e1')], { e1: [{ action }] }).handover.items[0]?.action).toBe(action);
  });

  it('covers every open room, although the latest report names only some', () => {
    expect(assembleSample('2026-05-29').handover.items[0]?.action).toBe(
      'Room 204: Scan and submit the passport. Rooms 207, 210, 211: Scan and submit the passports.',
    );
    expect(assembleSample('2026-05-30').handover.items[0]?.action).toBe('Submit the passports.');
  });

  it('is left out when the latest report asks for nothing', () => {
    const { handover } = run([event('e1'), second], { e1: [{ action }], e2: [{}] }, { links: linked });

    expect(handover.items[0]).not.toHaveProperty('action');
  });

  it('is left out when the issue is closed', () => {
    const { handover } = run([event('e1', { status: 'resolved' })], { e1: [{ action, outcome: 'resolved' }] });

    expect(handover.items[0]).not.toHaveProperty('action');
  });
});

describe('sources', () => {
  it('show the room, guest, time and status exactly as they were logged', () => {
    const { handover } = run([event('e1', { guest: 'Ann Example', status: 'unresolved' })], { e1: [{}] });

    expect(handover.sources).toEqual({
      e1: {
        text: 'Tap dripping in 101.', room: '101', guest: 'Ann Example',
        loggedAt: '10 Mar 2026, 23:30', status: 'unresolved',
      },
    });
  });

  it('say which night a prose entry belongs to, or that it is undated', () => {
    const { handover } = run(
      [],
      { prose_undated_1: [{ outcomeQuote: 'Lift stuck', rooms: [], summary: 'Lift stuck.' }], 'prose_2026-03-11_1': [{ rooms: [] }] },
      { proseText: 'Lift stuck.\n\n## Night of 10 March\n- Tap dripping in 101.' },
    );

    expect(handover.sources).toMatchObject({
      prose_undated_1: { loggedAt: null, status: null },
      'prose_2026-03-11_1': { loggedAt: 'Night ending 11 Mar 2026', status: null },
    });
  });
});

describe('when a summary fails its check', () => {
  const breakSummary = (extraction: Extraction): Extraction => ({
    ...extraction,
    entries: extraction.entries.map((entry) =>
      entry.entryId === 'evt_0014'
        ? { ...entry, reports: entry.reports.map((report) => ({ ...report, summary: 'Peter owes SGD 999.' })) }
        : entry,
    ),
  });
  const deposit = (items: ReturnType<typeof assembleSample>['handover']['items']) =>
    items.find(({ refs }) => refs.includes('evt_0014'));

  it('shows the original text with its date, and keeps everything code worked out', () => {
    const good = deposit(assembleSample('2026-05-30').handover.items);
    const bad = deposit(assembleSample('2026-05-30', breakSummary).handover.items);

    expect(bad).toMatchObject({ refs: good?.refs, state: good?.state, priority: good?.priority });
    expect(bad?.text).toBe(
      'Room 309: Log entry from 30 May 2026, 00:45: "Guest checks out tomorrow morning. The SGD 100 deposit was never collected (card declined on arrival, never re-attempted). Flag to finance before checkout."',
    );
    expect(bad).not.toHaveProperty('action');
    expect(bad?.flags.map(({ code }) => code)).toEqual(['ambiguous_date', 'needs_review']);
  });
});

describe('when an entry has no validated facts', () => {
  it('shows it as its own item and leaves the others alone', () => {
    const good = assembleSample('2026-05-30').handover.items;
    const { handover } = assembleSample('2026-05-30', (extraction) => ({
      ...extraction,
      entries: extraction.entries.map((entry) =>
        entry.entryId === 'evt_0023'
          ? { ...entry, reports: entry.reports.map((report) => ({ ...report, outcomeQuote: 'invented' })) }
          : entry,
      ),
    }));
    const withoutBasin = (items: typeof good) => items.filter(({ refs }) => !refs.includes('evt_0023'));

    expect(handover.items.find(({ refs }) => refs.includes('evt_0023'))).toMatchObject({
      refs: ['evt_0023'], state: 'new_tonight', priority: 'pending', lastUpdated: '2026-05-30',
      text: expect.stringMatching(/^Log entry from 30 May 2026, 03:50: "Housekeeping found/) as string,
      flags: [{ code: 'needs_review' }],
    });
    expect(withoutBasin(handover.items)).toEqual(withoutBasin(good));
  });

  it.each<[string, string, HotelEvent['status'], string, string]>([
    ['open tonight', '2026-03-10T23:30:00+08:00', 'pending', 'new_tonight', 'pending'],
    ['open earlier', '2026-03-09T23:30:00+08:00', 'pending', 'still_open', 'pending'],
    ['resolved tonight', '2026-03-10T23:30:00+08:00', 'resolved', 'new_tonight', 'fyi'],
    ['resolved earlier', '2026-03-09T23:30:00+08:00', 'resolved', 'resolved_earlier', 'fyi'],
  ])('takes state and priority from the date and status: %s', (_name, timestamp, status, state, priority) => {
    const { handover, decisions } = run([event('e1', { timestamp, status })], {});

    expect(handover.items).toMatchObject([{ state, priority, flags: [{ code: 'needs_review' }] }]);
    expect(decisions).toMatchObject([{ rule: 'needs_review' }]);
  });

  it('treats prose as open, and undated prose as unknown', () => {
    const { handover } = run([], {}, { proseText: 'Lift stuck.\n\n## Night of 10 March\n- Tap dripping.' });
    const byRef = (ref: string) => handover.items.find(({ refs }) => refs.includes(ref));

    expect(byRef('prose_2026-03-11_1')).toMatchObject({
      state: 'new_tonight', priority: 'pending', text: 'Log entry from the night ending 11 Mar 2026: "Tap dripping."',
    });
    expect(byRef('prose_undated_1')).toMatchObject({
      state: 'still_open', priority: 'pending', lastUpdated: null, text: 'Undated log entry: "Lift stuck."',
      flags: [{ code: 'date_unknown' }, { code: 'needs_review' }],
    });
  });
});

describe('everything else', () => {
  it('explains each item for the logs, without any text', () => {
    const { handover, decisions } = assembleSample('2026-05-30');

    expect(decisions).toHaveLength(handover.items.length);
    expect(decisions.map(({ refs }) => refs)).toEqual(handover.items.map(({ refs }) => refs));
    expect(decisions[0]).toEqual({ refs: handover.items[0]?.refs, state: 'still_open', priority: 'act', rule: 'legal_duty', flags: [] });
  });

  it('never loses an event that the model had nothing to say about', () => {
    const { handover } = run([event('e1')], { e1: [] });

    expect(handover.items[0]?.refs).toEqual(['e1']);
    expect(handover.warnings).toEqual([]);
  });

  it('warns about an entry that ended up nowhere', () => {
    const request: HandoverRequest = {
      hotel: { id: 'h1', name: 'Test Hotel', timezone: '+08:00' },
      events: [event('e1')], proseText: '', morningDate: '2026-03-11',
    };
    const nothingValidated = validateExtraction({ entries: [], links: [] }, []);
    const { handover } = assembleHandover({
      request, timeline: normalizeEntries(request), validated: nothingValidated,
    });

    expect(handover.warnings).toEqual(['Entry e1 could not be placed in the handover.']);
  });

  it('passes on the warnings of an empty feed', () => {
    expect(run([], {}).handover).toEqual({
      morningDate: '2026-03-11', items: [], sources: {}, otherText: [],
      warnings: ['No input received; verify the feed.'],
    });
  });

  it('handles an event ID that is also a JavaScript property name', () => {
    const { handover } = run([event('__proto__')], {});

    expect(Object.keys(handover.sources)).toEqual(['__proto__']);
  });
});
