import { describe, expect, it } from 'vitest';
import { findUnsupportedDetails } from '../../src/domain/check-draft.js';
import type { LogEntry } from '../../src/domain/normalize-entries.js';
import { validateExtraction } from '../../src/domain/validate-extraction.js';
import type { ExtractedReport } from '../../src/schemas/extraction.js';
import { makeEntry, makeFact, makeReport } from '../fixtures/builders.js';

const entry = makeEntry({
  text: 'Card declined for SGD 1000 deposit at 21:00. Mr Lim will ask the OTA on Saturday 30 May.',
  room: '309',
  guest: 'Jay Kumar',
});
const knownGuests = ['Jay Kumar', 'Hannah Lee'];

const check = (draft: string, source: LogEntry = entry) =>
  findUnsupportedDetails(draft, source, knownGuests);

describe('findUnsupportedDetails', () => {
  describe('accepts', () => {
    it.each([
      ['details from the text', 'The card was declined for the SGD 1000 deposit.'],
      ['a room found only in the room field', 'Room 309 has no deposit.'],
      ['a guest found only in the guest field', 'The card of Jay Kumar was declined.'],
      ['a possessive name', "The card is Kumar's."],
      ['a name after an abbreviation', 'The question is for Mr. Lim.'],
      ['a thousands separator', 'SGD 1,000 is missing.'],
      ['an amount with zero cents', 'SGD 1000.00 is missing.'],
      ['another way to write a full hour', 'It was declined at 21:00 (hour 21).'],
      ['a date and weekday from the text', 'They ask on Saturday, 30 May.'],
      ['ordinary words that start a sentence', 'Declined. Nobody paid. "Please call" was said.'],
      ['a number written as a word', 'One card was declined.'],
      ['"Room" and "Guest" with a capital', 'The deposit for Room 309 is due from the Guest.'],
    ])('%s', (_name, draft) => {
      expect(check(draft)).toEqual([]);
    });

    it('a room from a list without spaces', () => {
      const source = makeEntry({ text: 'Rooms 204,207,210 wet.', room: null, guest: null });

      expect(check('Room 207 is wet.', source)).toEqual([]);
      expect(check('Rooms 204,207,210 are wet.', source)).toEqual([]);
    });

    it('a Chinese name copied from the source', () => {
      const source = makeEntry({ text: '王先生的押金还没付', room: null, guest: null });

      expect(check('The deposit of 王先生 is not paid.', source)).toEqual([]);
    });

    it('another spelling of the same word', () => {
      const source = makeEntry({ text: 'the wifi keeps dropping', room: null, guest: null });

      expect(check('The Wi-Fi keeps dropping.', source)).toEqual([]);
    });

    it('an English summary of a Chinese entry', () => {
      const source = makeEntry({
        text: '312 那个 no-show（昨晚的 guaranteed booking）— 我已经按 booking terms 帮他收了一晚的费用了，这件事 settle 了。',
        room: null,
        guest: null,
      });

      expect(
        check('The room 312 no-show was charged for one night under the booking terms.', source),
      ).toEqual([]);
    });
  });

  describe('reports', () => {
    it.each([
      ['a wrong room', 'Room 310 has no deposit.', '310'],
      ['a wrong amount', 'SGD 500 is missing.', '500'],
      ['part of an amount', 'SGD 100 is missing.', '100'],
      ['a wrong amount with a separator', 'SGD 1,500 is missing.', '1,500'],
      ['an amount with invented cents', 'SGD 1000.50 is missing.', '1000.50'],
      ['a wrong time', 'It was declined at 22:00.', '22'],
      ['an invented day', 'They ask on 31 May.', '31'],
      ['an invented month', 'They ask on 30 June.', 'June'],
      ['an invented weekday', 'They ask on Sunday.', 'Sunday'],
      ['an invented name', 'The card of Peter was declined.', 'Peter'],
      ['an invented name after an abbreviation', 'The question is for Mr. Wong.', 'Wong'],
      ["another entry's guest", 'The card of Hannah was declined.', 'Hannah'],
      ["another entry's guest at the start", 'Hannah has no deposit.', 'Hannah'],
      ['an invented organisation', 'They will ask the FBI.', 'FBI'],
      ['a wrong room with a capital', 'The deposit for Room 310 is due.', '310'],
      ['an invented Chinese name', 'The question is for 陈先生.', '陈先生'],
      ['an invented Chinese sentence', '客人要求退款。', '客人要求退款'],
      ['a wrong amount in full-width digits', 'SGD ５００ is missing.', '500'],
    ])('%s', (_name, draft, detail) => {
      expect(check(draft)).toEqual([detail]);
    });

    it.each([
      'tomorrow', 'today', 'Tonight', 'yesterday', 'this morning', 'last night', 'next week',
    ])('the relative day "%s"', (words) => {
      expect(check(`The guest leaves ${words}.`)).toEqual([words]);
    });

    it('a relative day even when the source uses it', () => {
      const source = makeEntry({ text: 'Guest leaves tomorrow.' });

      expect(check('The guest leaves tomorrow.', source)).toEqual(['tomorrow']);
    });

    it('every problem once', () => {
      expect(check('Peter owes SGD 500, so ask Peter for 500 tomorrow.')).toEqual(
        expect.arrayContaining(['Peter', '500', 'tomorrow']),
      );
      expect(check('Peter owes SGD 500, so ask Peter for 500 tomorrow.')).toHaveLength(3);
    });
  });
});

describe('validateExtraction with unsupported drafts', () => {
  const source = makeEntry({ text: 'Tap dripping in 101. Lift stuck.' });
  const facts = [makeFact({ kind: 'active_safety_risk', quote: 'Lift stuck' })];
  const report = (changes: Partial<ExtractedReport>) => makeReport({ facts, ...changes });
  const validate = (...reports: ExtractedReport[]) =>
    validateExtraction({ entries: [{ entryId: 'e1', reports }], links: [] }, [source]);

  it.each([
    ['summary', { summary: 'The tap in room 999 is dripping.' }, ['999']],
    ['action', { action: 'Call Peter.' }, ['Peter']],
    ['summary and action', { summary: 'Room 999 drips.', action: 'Call Peter.' }, ['999', 'Peter']],
  ])('drops both texts but keeps the facts when the %s fails', (_name, changes, details) => {
    const original = report({ action: 'Call a plumber.', ...changes });
    const result = validate(original);

    expect(result.reports).toEqual([
      { ...original, id: 'e1#0', entryId: 'e1', summary: null, action: null },
    ]);
    expect(result.draftFailures).toEqual([{ reportId: 'e1#0', reason: 'unsupported_detail', details }]);
    expect(result.failures).toEqual([]);
  });

  it('reports a blank summary', () => {
    const { reports, draftFailures } = validate(report({ summary: ' ' }));

    expect(reports[0]?.summary).toBeNull();
    expect(draftFailures).toEqual([{ reportId: 'e1#0', reason: 'blank_summary', details: [] }]);
  });

  it('treats a blank action as no action, not as a failure', () => {
    const { reports, draftFailures } = validate(report({ action: '' }));

    expect(reports[0]).toMatchObject({ summary: makeReport().summary, action: null });
    expect(draftFailures).toEqual([]);
  });

  it('leaves the other reports of the entry alone', () => {
    const { reports } = validate(report({ summary: 'Room 999 drips.' }), report({ action: 'Call a plumber.' }));

    expect(reports[1]).toMatchObject({ summary: makeReport().summary, action: 'Call a plumber.' });
  });

  it('still fails the whole entry for a bad quote', () => {
    const result = validate(report({ outcomeQuote: 'invented', summary: 'Room 999 drips.' }));

    expect(result.reports).toEqual([]);
    expect(result.failures).toEqual([{ entryId: 'e1', reason: 'quote_not_found' }]);
    expect(result.draftFailures).toEqual([]);
  });

  it('knows the guests of the other entries', () => {
    const neighbour = makeEntry({ id: 'e2', guest: 'Hannah Lee' });
    const result = validateExtraction(
      {
        entries: [
          { entryId: 'e1', reports: [report({ summary: 'Hannah has a dripping tap.' })] },
          { entryId: 'e2', reports: [makeReport()] },
        ],
        links: [],
      },
      [source, neighbour],
    );

    expect(result.draftFailures).toMatchObject([{ reportId: 'e1#0', details: ['Hannah'] }]);
  });
});
