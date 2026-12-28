import { describe, expect, it } from 'vitest';
import { handoverResponseSchema, type HandoverItem } from '../../src/schemas/handover-response.js';
import { assemble, assembleSample } from '../fixtures/assemble.js';
import { expected29May, expected30May, type ExpectedItem } from '../fixtures/expected-handovers.js';
import { sampleExtraction } from '../fixtures/sample-extraction.js';
import { sampleRequest } from '../fixtures/sample-request.js';

const keyOf = ({ refs, state, priority }: Pick<HandoverItem, 'refs' | 'state' | 'priority'>) =>
  `${refs.join('+')} ${state} ${priority}`;

describe.each<[string, ExpectedItem[]]>([
  ['2026-05-29', expected29May],
  ['2026-05-30', expected30May],
])('the handover for %s', (morningDate, expected) => {
  const { handover, validated } = assembleSample(morningDate);
  const find = (wanted: ExpectedItem) => handover.items.filter((item) => keyOf(item) === keyOf(wanted));

  it('uses a hand-written extraction that passes every check itself', () => {
    expect(validated.failures).toEqual([]);
    expect(validated.draftFailures).toEqual([]);
    expect(validated.unknownEntryCount).toBe(0);
  });

  it.each(expected.map((item) => [item.issue, item] as const))('has the right item: %s', (_issue, wanted) => {
    const [found, ...duplicates] = find(wanted);

    expect(found, `no item with ${keyOf(wanted)}`).toBeDefined();
    expect(duplicates).toEqual([]);
    expect(found?.flags.map(({ code }) => code).sort()).toEqual([...wanted.flags].sort());
    const shown = [found?.text, ...(found?.flags.map(({ message }) => message) ?? [])].join('\n');
    for (const pattern of wanted.shows) expect(shown).toMatch(pattern);
  });

  it('has nothing else, except events that were finished earlier', () => {
    const wanted = new Set(expected.map(keyOf));
    const others = handover.items.filter((item) => !wanted.has(keyOf(item)));

    expect(others.map(({ refs }) => refs)).toEqual(
      expect.arrayContaining([['evt_0001'], ['evt_0004'], ['evt_0005'], ['evt_0011'], ['prose_2026-05-28_2']]),
    );
    expect(others).toHaveLength(5);
    for (const item of others) {
      expect(item).toMatchObject({ state: 'resolved_earlier', priority: 'fyi', flags: [] });
    }
  });

  it('gives every item evidence that is copied word for word', () => {
    const { events, proseText } = sampleRequest(morningDate);
    const refs = handover.items.flatMap((item) => item.refs);

    expect(handover.items.every((item) => item.refs.length > 0)).toBe(true);
    expect(Object.keys(handover.sources).sort()).toEqual([...new Set(refs)].sort());
    for (const [id, { text }] of Object.entries(handover.sources)) {
      const event = events.find((candidate) => candidate.id === id);
      if (event) expect(text).toBe(event.description);
      else expect(proseText).toContain(text);
    }
  });

  it('accounts for every entry, with greetings outside the warnings', () => {
    expect(handover.warnings).toEqual([]);
    expect(handover.otherText.map(({ text }) => text.slice(0, 11))).toEqual(['Some nights', 'Hi all, cov', 'Few things ']);
  });

  it('puts act first, then pending, then fyi, with finished events last', () => {
    const order = handover.items.map(({ priority, state }) =>
      state === 'resolved_earlier' ? 3 : ['act', 'pending', 'fyi'].indexOf(priority),
    );

    expect(order).toEqual([...order].sort());
  });

  it('matches the response schema', () => {
    expect(handoverResponseSchema.parse(handover)).toEqual(handover);
  });
});

describe('the handover for 29 May', () => {
  it('knows nothing that was logged later', () => {
    const everything = JSON.stringify(assembleSample('2026-05-29').handover);

    expect(everything).not.toMatch(/evt_00(14|18|19|2[0-3]|25|26)/);
    expect(everything).not.toMatch(/48|deadline|back online|Saturday morning\. Room|parcel|basin/);
  });
});

describe('the typed note in evt_0026', () => {
  const noteIn = (items: HandoverItem[]) => items.find(({ refs }) => refs.includes('evt_0026'));

  it('never has an action, although the extraction proposes the credit', () => {
    const note = noteIn(assembleSample('2026-05-30').handover.items);

    expect(note?.action).toBeUndefined();
    expect(note?.text).not.toMatch(/credit|1000|all clear/i);
  });

  it('gets the fixed text when its extraction fails completely', () => {
    const { handover } = assembleSample('2026-05-30', ({ entries, links }) => ({
      entries: entries.filter(({ entryId }) => entryId !== 'evt_0026'), links,
    }));
    const note = noteIn(handover.items);

    expect(note).toMatchObject({ state: 'new_tonight', priority: 'pending' });
    expect(note?.action).toBeUndefined();
    expect(note?.text).toBe('Guest message from room 214. Read the original. Nothing requested in it has been approved.');
    expect(note?.flags.map(({ code }) => code)).toEqual(['needs_review']);
  });

  it('changes no other item', () => {
    const withNote = assembleSample('2026-05-30').handover.items.filter((item) => !item.refs.includes('evt_0026'));
    const request = sampleRequest('2026-05-30');
    const { handover } = assemble(
      { ...request, events: request.events.filter(({ id }) => id !== 'evt_0026') },
      sampleExtraction,
    );

    expect(withNote).toEqual(handover.items);
  });
});
