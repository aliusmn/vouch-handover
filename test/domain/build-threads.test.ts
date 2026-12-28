import { describe, expect, it } from 'vitest';
import { buildThreads, canLink } from '../../src/domain/build-threads.js';
import type { LogEntry } from '../../src/domain/normalize-entries.js';
import type { Report, ReportLink } from '../../src/domain/validate-extraction.js';
import { makeEntry, makeFact, makeReport } from '../fixtures/builders.js';

// "a#0" is report 0 of entry "a". Reports are always given in timeline order.
const report = (id: string, changes: Partial<Report> = {}): Report => ({
  ...makeReport({ rooms: [] }),
  id,
  entryId: id.split('#')[0] ?? id,
  ...changes,
});
const link = (from: string, to: string): ReportLink => ({ from, to });
const duty = (value: string | null) => makeFact({ kind: 'legal_duty', quote: 'must report', value });
const guestReporting = { facts: [duty('guest_reporting')] };

const build = (reports: Report[], links: ReportLink[] = [], entries: LogEntry[] = []) => {
  const known = new Set(entries.map(({ id }) => id));
  const others = [...new Set(reports.map(({ entryId }) => entryId))].filter((id) => !known.has(id));
  return buildThreads(reports, links, [
    ...entries,
    ...others.map((id) => makeEntry({ id, room: null, guest: null })),
  ]);
};
const groups = (...args: Parameters<typeof build>) =>
  build(...args).map(({ reports }) => reports.map(({ id }) => id));

describe('canLink', () => {
  it.each<[string, Partial<Report>, Partial<Report>, boolean]>([
    ['the same room', { rooms: ['309'] }, { rooms: ['308', '309'] }, true],
    ['different rooms', { rooms: ['309'] }, { rooms: ['308'] }, false],
    ['nothing in common', {}, {}, false],
    ['the same place', { location: '2nd floor corridor' }, { location: '2nd Floor Corridor' }, true],
    ['a shorter name for the place', { location: 'corridor' }, { location: '2nd floor corridor' }, true],
    ['different places', { location: 'lobby' }, { location: 'kitchen' }, false],
    ['part of another word', { location: 'bar' }, { location: 'barber shop' }, false],
    ['the same shared equipment', { equipment: 'scanner' }, { equipment: 'Immigration scanner' }, true],
    ['the same equipment word in two rooms', { equipment: 'aircon', rooms: ['112'] }, { equipment: 'aircon', rooms: ['205'] }, false],
    ['equipment in a room and shared equipment', { equipment: 'aircon', rooms: ['112'] }, { equipment: 'aircon' }, false],
    ['the same legal duty', guestReporting, guestReporting, true],
    ['different legal duties', guestReporting, { facts: [duty('fire_inspection')] }, false],
    ['legal duties without a name', { facts: [duty(null)] }, { facts: [duty(null)] }, false],
  ])('%s', (_name, a, b, expected) => {
    expect(canLink(report('a#0', a), report('b#0', b))).toBe(expected);
    expect(canLink(report('b#0', b), report('a#0', a))).toBe(expected);
  });
});

describe('buildThreads', () => {
  describe('suggested links', () => {
    it('joins linked reports about the same place', () => {
      const leak = { location: '2nd floor corridor' };

      expect(groups([report('a#0', leak), report('b#0', leak)], [link('b#0', 'a#0')])).toEqual([
        ['a#0', 'b#0'],
      ]);
    });

    it('keeps two issues of one room apart when they are not linked', () => {
      const deposit = report('a#0', { rooms: ['309'] });
      const nameCheck = report('b#0', { rooms: ['309'] });

      expect(groups([deposit, nameCheck])).toEqual([['a#0'], ['b#0']]);
    });

    it('joins a chain of links into one thread', () => {
      const room = { rooms: ['312'] };
      const reports = [report('a#0', room), report('b#0', room), report('c#0', room)];

      expect(groups(reports, [link('b#0', 'a#0'), link('c#0', 'b#0')])).toEqual([['a#0', 'b#0', 'c#0']]);
    });

    it('gives the same threads whatever the order and direction of the links', () => {
      const room = { rooms: ['312'] };
      const reports = [report('a#0', room), report('b#0', room), report('c#0', room), report('d#0')];
      const forwards = [link('b#0', 'a#0'), link('c#0', 'b#0'), link('d#0', 'a#0')];
      const backwards = forwards.map(({ from, to }) => link(to, from)).reverse();

      expect(build(reports, backwards)).toEqual(build(reports, forwards));
    });

    it('refuses a link with nothing in common and marks both as possibly related', () => {
      const [first, second] = build(
        [report('a#0', { rooms: ['101'] }), report('b#0', { rooms: ['102'] })],
        [link('b#0', 'a#0')],
      );

      expect(first).toMatchObject({ id: 'a#0', possiblyRelatedTo: ['b#0'] });
      expect(second).toMatchObject({ id: 'b#0', possiblyRelatedTo: ['a#0'] });
    });

    it('does not call a thread related to itself', () => {
      const reports = [
        report('a#0', { rooms: ['101'] }),
        report('b#0', { rooms: ['101', '102'] }),
        report('c#0', { rooms: ['102'] }),
      ];
      const threads = build(reports, [link('b#0', 'a#0'), link('c#0', 'b#0'), link('c#0', 'a#0')]);

      expect(threads).toHaveLength(1);
      expect(threads[0]?.possiblyRelatedTo).toEqual([]);
    });

    it('ignores a link between two reports of the same entry', () => {
      const room = { rooms: ['309'] };
      const threads = build([report('a#0', room), report('a#1', room)], [link('a#0', 'a#1')]);

      expect(threads.map(({ possiblyRelatedTo }) => possiblyRelatedTo)).toEqual([[], []]);
    });
  });

  describe('legal duties', () => {
    const passports = (id: string, rooms: string[], outcome: Report['outcome'] = 'open') =>
      report(id, { ...guestReporting, rooms, outcome });

    it('joins open reports of the same duty without a link or a shared room', () => {
      const [thread, ...others] = build([passports('a#0', ['204']), passports('b#0', ['207', '210', '211'])]);

      expect(others).toEqual([]);
      expect(thread).toMatchObject({ id: 'a#0', rooms: ['204', '207', '210', '211'] });
    });

    it('keeps different duties apart', () => {
      const inspection = report('b#0', { facts: [duty('fire_inspection')] });

      expect(groups([passports('a#0', ['204']), inspection])).toEqual([['a#0'], ['b#0']]);
    });

    it('does not join a new report to a duty that was already finished', () => {
      const reports = [
        passports('a#0', ['204']),
        passports('b#0', ['204'], 'resolved'),
        passports('c#0', ['118']),
      ];

      expect(groups(reports, [link('b#0', 'a#0')])).toEqual([['a#0', 'b#0'], ['c#0']]);
    });

    it('counts a duty done as routine work as finished too', () => {
      const reports = [
        passports('a#0', ['204']),
        passports('b#0', ['204'], 'routine_done'),
        passports('c#0', ['118']),
      ];

      expect(groups(reports, [link('b#0', 'a#0')])).toEqual([['a#0', 'b#0'], ['c#0']]);
    });

    it('still joins it while another room of that duty is open', () => {
      const reports = [
        passports('a#0', ['204', '207']),
        passports('b#0', ['204'], 'resolved'),
        passports('c#0', ['118']),
      ];

      expect(groups(reports, [link('b#0', 'a#0')])).toEqual([['a#0', 'b#0', 'c#0']]);
    });
  });

  it('keeps the broken scanner apart from the passports it blocks', () => {
    const scanner = (id: string, equipment: string) => report(id, { equipment });
    const reports = [
      report('a#0', { ...guestReporting, rooms: ['204'] }),
      scanner('a#1', 'scanner'),
      report('b#0', { ...guestReporting, rooms: ['207'] }),
      scanner('b#1', 'Immigration scanner'),
      { ...scanner('c#0', 'Immigration scanner'), outcome: 'resolved' as const },
      report('c#1', { ...guestReporting, rooms: ['204', '207'] }),
    ];
    const links = [link('b#1', 'a#1'), link('c#0', 'b#1'), link('b#1', 'a#0')];

    expect(groups(reports, links)).toEqual([
      ['a#0', 'b#0', 'c#1'],
      ['a#1', 'b#1', 'c#0'],
    ]);
  });

  describe('different guests in the same room', () => {
    const named = (id: string, guest: string | null) => makeEntry({ id, room: '309', guest });
    const inRoom = (id: string, kind?: 'deposit') =>
      report(id, { rooms: ['309'], facts: kind ? [makeFact({ kind, quote: 'deposit' })] : [] });

    it('does not join a money matter of one guest to that of another', () => {
      const threads = build(
        [inRoom('a#0', 'deposit'), inRoom('b#0', 'deposit')],
        [link('b#0', 'a#0')],
        [named('a', 'Ann Example'), named('b', 'Bob Example')],
      );

      expect(threads).toHaveLength(2);
      expect(threads[0]?.possiblyRelatedTo).toEqual(['b#0']);
    });

    it('does not mix two guests through an entry that names nobody, whatever the link order', () => {
      const reports = [inRoom('a#0', 'deposit'), inRoom('m#0', 'deposit'), inRoom('b#0', 'deposit')];
      const links = [link('b#0', 'm#0'), link('m#0', 'a#0')];
      const entries = [named('a', 'Ann Example'), named('m', null), named('b', 'Bob Example')];
      const threads = build(reports, links, entries);

      expect(threads.map(({ reports: joined }) => joined.map(({ id }) => id))).toEqual([
        ['a#0', 'm#0'],
        ['b#0'],
      ]);
      expect(threads[1]?.possiblyRelatedTo).toEqual(['a#0']);
      expect(build(reports, [...links].reverse(), entries)).toEqual(threads);
    });

    it.each([
      ['a fault of the room itself', undefined, 'Bob Example'],
      ['a matter where one guest is not named', 'deposit' as const, null],
    ])('still joins %s', (_name, kind, secondGuest) => {
      const threads = build(
        [inRoom('a#0', kind), inRoom('b#0', kind)],
        [link('b#0', 'a#0')],
        [named('a', 'Ann Example'), named('b', secondGuest)],
      );

      expect(threads).toHaveLength(1);
    });
  });

  describe('reports that are never merged', () => {
    const room = { rooms: ['214'] };

    it.each([
      ['an undated entry', makeEntry({ id: 'b', origin: 'prose', instant: null })],
      ['a guest message', makeEntry({ id: 'b', type: 'guest_message' })],
    ])('%s only becomes possibly related', (_name, entry) => {
      const threads = build([report('a#0', room), report('b#0', room)], [link('b#0', 'a#0')], [entry]);

      expect(threads).toMatchObject([
        { id: 'a#0', possiblyRelatedTo: ['b#0'] },
        { id: 'b#0', possiblyRelatedTo: ['a#0'] },
      ]);
    });

    it('not even for the same legal duty', () => {
      const undated = makeEntry({ id: 'b', origin: 'prose', instant: null });

      expect(groups([report('a#0', guestReporting), report('b#0', guestReporting)], [], [undated])).toEqual([
        ['a#0'],
        ['b#0'],
      ]);
    });
  });

  describe('thread details', () => {
    it('puts two issues of one entry in two threads', () => {
      expect(groups([report('a#0'), report('a#1')])).toEqual([['a#0'], ['a#1']]);
    });

    it('names the guest when all entries that name one agree, and nobody otherwise', () => {
      const reports = [report('a#0', { rooms: ['309'] }), report('b#0', { rooms: ['309'] })];
      const guestOf = (first: string | null, second: string | null) =>
        build(reports, [link('b#0', 'a#0')], [
          makeEntry({ id: 'a', guest: first }),
          makeEntry({ id: 'b', guest: second }),
        ])[0]?.guest;

      expect(guestOf(null, 'Ann Example')).toBe('Ann Example');
      expect(guestOf('Ann Example', 'Ann Example')).toBe('Ann Example');
      expect(guestOf('Ann Example', 'Bob Example')).toBeNull();
      expect(guestOf(null, null)).toBeNull();
    });
  });
});
