import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeEntries } from '../../src/domain/normalize-entries.js';
import type { HandoverRequest } from '../../src/schemas/handover-request.js';

type HotelEvent = HandoverRequest['events'][number];

const event = (changes: Partial<HotelEvent> = {}): HotelEvent => ({
  id: 'e1',
  timestamp: '2026-03-10T23:30:00+08:00',
  type: 'note',
  room: '101',
  guest: 'Sam Example',
  description: 'Left a bag at the desk.',
  status: 'pending',
  ...changes,
});

const request = (changes: Partial<HandoverRequest> = {}): HandoverRequest => ({
  hotel: { id: 'h1', name: 'Test Hotel', timezone: '+08:00' },
  events: [event()],
  proseText: '',
  morningDate: '2026-03-11',
  ...changes,
});

const ids = (input: HandoverRequest) => normalizeEntries(input).entries.map(({ id }) => id);

describe('normalizeEntries', () => {
  describe('with the supplied data', () => {
    const sample = JSON.parse(readFileSync('data/events.json', 'utf8')) as Pick<
      HandoverRequest,
      'hotel' | 'events'
    >;
    const sampleRequest = (morningDate: string): HandoverRequest => ({
      hotel: sample.hotel,
      events: sample.events,
      proseText: readFileSync('data/night-logs.md', 'utf8'),
      morningDate,
    });
    const lateOn29May = [
      'evt_0014', 'evt_0018', 'evt_0019', 'evt_0020', 'evt_0021',
      'evt_0022', 'evt_0023', 'evt_0025', 'evt_0026',
    ];

    it('keeps nothing at all from events after the cutoff on 29 May', () => {
      const result = normalizeEntries(sampleRequest('2026-05-29'));
      const everything = JSON.stringify(result);
      const lateEvents = sample.events.filter(({ id }) => lateOn29May.includes(id));

      expect(lateEvents).toHaveLength(9);
      for (const { id, description } of lateEvents) {
        expect(everything).not.toContain(id);
        expect(everything).not.toContain(JSON.stringify(description).slice(1, -1));
      }
      expect(result.entries).toHaveLength(17 + 11);
      expect(result.counts).toEqual({ received: 37, droppedAfterCutoff: 9, undated: 0 });
      expect(result.warnings).toEqual([]);
    });

    it('keeps all 26 events and 11 prose entries on 30 May', () => {
      const { entries, counts, warnings } = normalizeEntries(sampleRequest('2026-05-30'));

      expect(entries.filter(({ origin }) => origin === 'event')).toHaveLength(26);
      expect(entries.filter(({ origin }) => origin === 'prose')).toHaveLength(11);
      expect(counts).toEqual({ received: 37, droppedAfterCutoff: 0, undated: 0 });
      expect(warnings).toEqual([]);
    });

    it('drops the prose night on an earlier morning', () => {
      const { entries } = normalizeEntries(sampleRequest('2026-05-27'));

      expect(entries.every(({ origin }) => origin === 'event')).toBe(true);
      expect(entries.length).toBeGreaterThan(0);
    });

    it('gives the same entries in the same order when the events are shuffled', () => {
      const original = sampleRequest('2026-05-30');
      const reversed = { ...original, events: [...original.events].reverse() };

      expect(normalizeEntries(reversed)).toEqual(normalizeEntries(original));
    });
  });

  it('turns an event into an entry with its text unchanged', () => {
    const description = '  客人 left <b>a bag</b>.\n';

    expect(normalizeEntries(request({ events: [event({ description })] })).entries).toEqual([
      {
        id: 'e1',
        origin: 'event',
        type: 'note',
        text: description,
        instant: Date.parse('2026-03-10T23:30:00+08:00'),
        nightEnding: null,
        room: '101',
        guest: 'Sam Example',
        status: 'open',
      },
    ]);
  });

  it('turns prose into an entry placed at the end of its night', () => {
    const proseText = '## Night of 10 March\n- Lift stuck.';

    expect(normalizeEntries(request({ events: [], proseText })).entries).toEqual([
      {
        id: 'prose_2026-03-11_1',
        origin: 'prose',
        type: null,
        text: 'Lift stuck.',
        instant: Date.parse('2026-03-11T07:00:00+08:00'),
        nightEnding: '2026-03-11',
        room: null,
        guest: null,
        status: null,
      },
    ]);
  });

  describe('order', () => {
    it('follows time, not input position or the written offset', () => {
      const events = [
        event({ id: 'third', timestamp: '2026-03-11T02:00:00+08:00' }),
        event({ id: 'second', timestamp: '2026-03-10T16:30:00Z' }),
        event({ id: 'first', timestamp: '2026-03-10T23:59:00+08:00' }),
      ];

      expect(ids(request({ events }))).toEqual(['first', 'second', 'third']);
    });

    it('is stable for events at the same time', () => {
      const events = [event({ id: 'b' }), event({ id: 'a' })];

      expect(ids(request({ events }))).toEqual(ids(request({ events: [...events].reverse() })));
    });

    it('puts prose after the events of its night, in written order, and undated text last', () => {
      const bullets = Array.from({ length: 11 }, (_, index) => `- Item ${String(index + 1)}.`);
      const proseText = ['No date here.', '', '## Night of 9 March', ...bullets].join('\n');
      const events = [event({ id: 'later' }), event({ id: 'same', timestamp: '2026-03-10T01:00:00+08:00' })];

      expect(ids(request({ events, proseText }))).toEqual([
        'same',
        ...bullets.map((_, index) => `prose_2026-03-10_${String(index + 1)}`),
        'later',
        'prose_undated_1',
      ]);
    });
  });

  describe('cutoff', () => {
    it.each([
      ['2026-03-11T07:00:00+08:00', ['e1']],
      ['2026-03-11T07:00:01+08:00', []],
    ])('an event at %s gives %j', (timestamp, expected) => {
      expect(ids(request({ events: [event({ timestamp })] }))).toEqual(expected);
    });

    it('never mentions a late event in a warning', () => {
      const late = { timestamp: '2026-03-11T08:00:00+08:00' };
      const events = [
        event(),
        event({ ...late, id: 'late1', status: 'escalated' }),
        event({ ...late, id: 'late2', description: '' }),
      ];

      expect(normalizeEntries(request({ events })).warnings).toEqual([]);
    });
  });

  describe('status', () => {
    it.each([
      ['pending', 'open'],
      ['unresolved', 'open'],
      ['resolved', 'resolved'],
    ])('reads %s as %s without a warning', (status, expected) => {
      const { entries, warnings } = normalizeEntries(request({ events: [event({ status })] }));

      expect(entries[0]?.status).toBe(expected);
      expect(warnings).toEqual([]);
    });

    it('treats an unknown status as open and warns, naming the event', () => {
      const { entries, warnings } = normalizeEntries(
        request({ events: [event({ status: 'escalated' })] }),
      );

      expect(entries[0]?.status).toBe('open');
      expect(warnings).toEqual([expect.stringContaining('e1')]);
    });
  });

  it('treats a blank room or guest as unknown', () => {
    const { entries } = normalizeEntries(request({ events: [event({ room: '', guest: ' ' })] }));

    expect(entries[0]).toMatchObject({ room: null, guest: null });
  });

  describe('feed problems', () => {
    it.each(['', '  \n'])('warns about an empty feed with prose %j', (proseText) => {
      expect(normalizeEntries(request({ events: [], proseText }))).toEqual({
        entries: [],
        otherText: [],
        warnings: ['No input received; verify the feed.'],
        counts: { received: 0, droppedAfterCutoff: 0, undated: 0 },
      });
    });

    it('keeps older entries but warns when nothing arrived for this shift', () => {
      const { entries, warnings } = normalizeEntries(request({ morningDate: '2026-03-14' }));

      expect(entries).toHaveLength(1);
      expect(warnings).toEqual([expect.stringMatching(/nothing was received.*2026-03-14/i)]);
    });

    it('warns the same way when every entry is after the cutoff', () => {
      const { entries, warnings } = normalizeEntries(request({ morningDate: '2026-03-01' }));

      expect(entries).toEqual([]);
      expect(warnings).toEqual([expect.stringMatching(/nothing was received.*2026-03-01/i)]);
    });

    it('keeps undated prose and names it in a warning', () => {
      const { entries, warnings, counts } = normalizeEntries(request({ proseText: 'Lift stuck.' }));

      expect(entries[1]).toMatchObject({ id: 'prose_undated_1', instant: null, nightEnding: null });
      expect(warnings).toEqual([expect.stringContaining('prose_undated_1')]);
      expect(counts.undated).toBe(1);
    });

    it('leaves out an event with a blank description and names it in a warning', () => {
      const { entries, warnings } = normalizeEntries(
        request({ events: [event({ description: ' \n' })] }),
      );

      expect(entries).toEqual([]);
      expect(warnings).toEqual([expect.stringContaining('e1')]);
    });
  });

  it('puts the file introduction in otherText without a warning', () => {
    const proseText = '> About these logs.\n\n## Night of 10 March\n- Lift stuck.';
    const { otherText, warnings, entries, counts } = normalizeEntries(request({ proseText }));

    expect(otherText).toEqual([{ id: 'prose_introduction_1', text: 'About these logs.' }]);
    expect(warnings).toEqual([]);
    expect(entries).toHaveLength(2);
    expect(counts.received).toBe(2);
  });

  it('never gives prose an ID that an event already uses, even a late event', () => {
    const events = [
      event({ id: 'prose_2026-03-11_1' }),
      event({ id: 'prose_introduction_1', timestamp: '2026-03-12T08:00:00+08:00' }),
    ];
    const proseText = '> About these logs.\n\n## Night of 10 March\n- Lift stuck.';
    const { entries, otherText } = normalizeEntries(request({ events, proseText }));

    expect(entries.map(({ origin }) => origin)).toEqual(['event', 'prose']);
    expect(entries[0]?.id).toBe('prose_2026-03-11_1');
    expect(entries[1]?.id).not.toBe('prose_2026-03-11_1');
    expect(otherText[0]?.id).not.toBe('prose_introduction_1');
  });
});
