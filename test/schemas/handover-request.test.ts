import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseHandoverRequest } from '../../src/schemas/handover-request.js';

const validEvent = {
  id: 'e1',
  timestamp: '2026-03-10T23:30:00+08:00',
  type: 'note',
  room: '101',
  guest: 'Sam Example',
  description: 'Left a bag at the desk.',
  status: 'pending',
};

const validRequest = {
  hotel: { id: 'h1', name: 'Test Hotel', timezone: '+08:00' },
  events: [validEvent],
  proseText: '',
  morningDate: '2026-03-11',
};

const requestWithEvent = (changes: object) => ({
  ...validRequest,
  events: [{ ...validEvent, ...changes }],
});

const requestWithTimezone = (timezone: unknown) => ({
  ...validRequest,
  hotel: { ...validRequest.hotel, timezone },
});

const without = (source: object, field: string) =>
  Object.fromEntries(Object.entries(source).filter(([key]) => key !== field));

function rejectionMessage(input: unknown): string {
  const result = parseHandoverRequest(input);
  if (result.ok) throw new Error('Expected the request to be rejected');
  return result.message;
}

describe('parseHandoverRequest', () => {
  describe('accepts', () => {
    it('the supplied sample data, unchanged', () => {
      const sample = JSON.parse(readFileSync('data/events.json', 'utf8')) as {
        hotel: unknown;
        events: { id: string; timestamp: string; description: string }[];
      };
      const proseText = readFileSync('data/night-logs.md', 'utf8');

      const result = parseHandoverRequest({
        hotel: sample.hotel,
        events: sample.events,
        proseText,
        morningDate: '2026-05-30',
      });

      expect(result).toMatchObject({
        ok: true,
        value: { events: sample.events, proseText, morningDate: '2026-05-30' },
      });
    });

    it('an empty feed', () => {
      expect(parseHandoverRequest({ ...validRequest, events: [] }).ok).toBe(true);
    });

    it.each([
      ['a null room and guest', { room: null, guest: null }],
      ['an extra field', { shift: 'night' }],
      ['an unknown event type', { type: 'something_new' }],
      ['an unknown status', { status: 'escalated' }],
      ['a UTC timestamp', { timestamp: '2026-03-10T15:30:00Z' }],
    ])('an event with %s', (_name, changes) => {
      expect(parseHandoverRequest(requestWithEvent(changes)).ok).toBe(true);
    });

    it('extra top-level fields', () => {
      expect(parseHandoverRequest({ ...validRequest, note: 'extra' }).ok).toBe(true);
    });

    it.each(['+08:00', '-03:30', '+00:00', '+14:00'])('timezone %s', (timezone) => {
      expect(parseHandoverRequest(requestWithTimezone(timezone)).ok).toBe(true);
    });
  });

  describe('rejects and names the field', () => {
    it.each(['hotel', 'events', 'proseText', 'morningDate'])('missing %s', (field) => {
      const message = rejectionMessage(without(validRequest, field));

      expect(message).toContain(field);
      expect(message).toMatch(/required/i);
    });

    it.each(['id', 'timestamp', 'type', 'room', 'guest', 'description', 'status'])(
      'an event without %s',
      (field) => {
        const message = rejectionMessage({ ...validRequest, events: [without(validEvent, field)] });

        expect(message).toContain(`events[0].${field}`);
        expect(message).toMatch(/required/i);
      },
    );

    it.each([
      ['a numeric room', requestWithEvent({ room: 123 }), 'events[0].room'],
      ['a numeric event ID', requestWithEvent({ id: 1 }), 'events[0].id'],
      ['an empty event ID', requestWithEvent({ id: '' }), 'events[0].id'],
      ['null prose', { ...validRequest, proseText: null }, 'proseText'],
      ['events as an object', { ...validRequest, events: {} }, 'events'],
      ['a numeric hotel ID', { ...validRequest, hotel: { ...validRequest.hotel, id: 7 } }, 'hotel.id'],
    ])('%s', (_name, input, field) => {
      expect(rejectionMessage(input)).toContain(field);
    });

    it.each(['id', 'name', 'timezone'])('a hotel without %s', (field) => {
      const message = rejectionMessage({ ...validRequest, hotel: without(validRequest.hotel, field) });

      expect(message).toContain(`hotel.${field}`);
      expect(message).toMatch(/required/i);
    });

    it.each(['room', 'guest'])('a numeric %s, saying that null is allowed', (field) => {
      const message = rejectionMessage(requestWithEvent({ [field]: 123 }));

      expect(message).toContain(`events[0].${field}`);
      expect(message).toMatch(/null/);
    });

    it('the position of the bad event, not just the field', () => {
      const events = [validEvent, { ...validEvent, id: 'e2', room: 123 }];

      expect(rejectionMessage({ ...validRequest, events })).toContain('events[1].room');
    });

    it.each(['2026-02-30', '2026-13-01', '30-05-2026', '2026-03-11T00:00:00Z', ''])(
      'morning date "%s"',
      (morningDate) => {
        expect(rejectionMessage({ ...validRequest, morningDate })).toContain('morningDate');
      },
    );

    it.each([
      ['without an offset', '2026-03-10T23:30:00'],
      ['with an impossible date', '2026-02-30T23:30:00+08:00'],
      ['with an impossible time', '2026-03-10T25:00:00+08:00'],
      ['that is only a date', '2026-03-10'],
      ['without seconds', '2026-03-10T23:30+08:00'],
    ])('a timestamp %s', (_name, timestamp) => {
      expect(rejectionMessage(requestWithEvent({ timestamp }))).toContain('events[0].timestamp');
    });

    it.each(['Asia/Singapore', '+25:00', '+08:75', '+0800', '08:00', 'Z', ''])(
      'timezone "%s"',
      (timezone) => {
        const message = rejectionMessage(requestWithTimezone(timezone));

        expect(message).toContain('hotel.timezone');
        expect(message).toContain('+08:00');
      },
    );

    it('duplicate event IDs, naming the ID', () => {
      const events = [validEvent, { ...validEvent, description: 'Something else.' }];

      const message = rejectionMessage({ ...validRequest, events });

      expect(message).toMatch(/duplicate/i);
      expect(message).toContain('e1');
    });

    it.each([null, undefined, 'text', 42, []])('a body that is not an object: %j', (body) => {
      expect(rejectionMessage(body)).toMatch(/object/i);
    });
  });

  it('never repeats guest names or log text in the message', () => {
    const message = rejectionMessage(requestWithEvent({ room: 123 }));

    expect(message).not.toContain(validEvent.guest);
    expect(message).not.toContain(validEvent.description);
  });
});
