import { describe, expect, it } from 'vitest';
import type { LogEntry } from '../../src/domain/normalize-entries.js';
import { validateExtraction } from '../../src/domain/validate-extraction.js';
import type { ExtractedReport, Extraction, Fact } from '../../src/schemas/extraction.js';
import { makeEntry, makeFact, makeReport } from '../fixtures/builders.js';

// e1 is always valid, so every test also shows that one bad entry leaves the others alone.
const good = makeEntry();
const goodResult = { entryId: 'e1', reports: [makeReport()] };

const TEXT = 'Rooms 204 and 215: scanner offline in the lobby. Submit within 48 hours. Stays 4 nights.';
const other = (changes: Partial<LogEntry> = {}) =>
  makeEntry({ id: 'e2', text: TEXT, room: '309', ...changes });

const reportOnOther = (changes: Partial<ExtractedReport> = {}) =>
  makeReport({
    summary: 'The scanner is offline.',
    outcomeQuote: 'scanner offline',
    rooms: ['204'],
    ...changes,
  });

const validate = (reports: ExtractedReport[], entry = other(), links: Extraction['links'] = []) =>
  validateExtraction({ entries: [goodResult, { entryId: 'e2', reports }], links }, [good, entry]);

const failureOf = (report: ExtractedReport, entry?: LogEntry) => {
  const { failures, reports } = validate([report], entry);
  expect(reports.map(({ entryId }) => entryId)).toContain('e1');
  return failures;
};

const withFact = (changes: Partial<Fact>) => reportOnOther({ facts: [makeFact(changes)] });

describe('validateExtraction', () => {
  it('returns proven reports with an ID and their entry', () => {
    const second = reportOnOther({ outcome: 'resolved' });

    expect(validate([reportOnOther(), second])).toEqual({
      reports: [
        { ...makeReport(), id: 'e1#0', entryId: 'e1' },
        { ...reportOnOther(), id: 'e2#0', entryId: 'e2' },
        { ...second, id: 'e2#1', entryId: 'e2' },
      ],
      draftFailures: [],
      noContentIds: [],
      failures: [],
      links: [],
      unknownEntryCount: 0,
    });
  });

  it('follows the order of the timeline, not of the model', () => {
    const entries = [{ entryId: 'e2', reports: [reportOnOther()] }, goodResult];
    const { reports } = validateExtraction({ entries, links: [] }, [good, other()]);

    expect(reports.map(({ id }) => id)).toEqual(['e1#0', 'e2#0']);
  });

  describe('quotes', () => {
    it.each([
      ['invented', 'scanner is broken'],
      ['changed in one letter', 'Scanner offline'],
      ['joined from two places', 'scanner offline within 48 hours'],
      ['empty', ''],
      ['blank', '  '],
      ['taken from another entry', 'Tap dripping'],
    ])('rejects an outcome quote that is %s', (_name, outcomeQuote) => {
      expect(failureOf(reportOnOther({ outcomeQuote }))).toEqual([
        { entryId: 'e2', reason: 'quote_not_found' },
      ]);
    });

    it('rejects a fact with an invented quote', () => {
      expect(failureOf(withFact({ quote: 'leaves at noon' }))).toEqual([
        { entryId: 'e2', reason: 'quote_not_found' },
      ]);
    });

    it('accepts an exact Chinese quote', () => {
      const entry = other({ text: '208 房的保险箱打不开了，明天一早要退房。' });
      const report = reportOnOther({ outcomeQuote: '保险箱打不开了', rooms: ['208'] });

      expect(failureOf(report, entry)).toEqual([]);
    });
  });

  describe('text wrapped over several lines', () => {
    const wrapped = other({ text: 'The lift in the main\r\n  lobby is stuck again.' });
    const report = (changes: Partial<ExtractedReport>) =>
      reportOnOther({ outcomeQuote: 'lobby is stuck', rooms: [], ...changes });

    it('accepts a quote and a place that ignore the line break', () => {
      const outcomeQuote = 'The lift in the main lobby is stuck';

      expect(failureOf(report({ outcomeQuote, location: 'main lobby' }), wrapped)).toEqual([]);
    });

    it('still rejects a quote with words run together', () => {
      expect(failureOf(report({ outcomeQuote: 'the mainlobby' }), wrapped)).toEqual([
        { entryId: 'e2', reason: 'quote_not_found' },
      ]);
    });
  });

  describe('coverage', () => {
    it('fails an entry the model left out', () => {
      const { failures, reports } = validateExtraction({ entries: [goodResult], links: [] }, [good, other()]);

      expect(failures).toEqual([{ entryId: 'e2', reason: 'missing_entry' }]);
      expect(reports).toHaveLength(1);
    });

    it('fails an entry the model returned twice', () => {
      const twice = { entryId: 'e2', reports: [reportOnOther()] };
      const { failures, reports } = validateExtraction(
        { entries: [goodResult, twice, twice], links: [] },
        [good, other()],
      );

      expect(failures).toEqual([{ entryId: 'e2', reason: 'duplicate_entry' }]);
      expect(reports.map(({ entryId }) => entryId)).toEqual(['e1']);
    });

    it('ignores an entry that was never sent, and counts it', () => {
      const result = validateExtraction(
        { entries: [goodResult, { entryId: 'made-up', reports: [reportOnOther()] }], links: [] },
        [good],
      );

      expect(result).toMatchObject({ failures: [], unknownEntryCount: 1 });
      expect(result.reports).toHaveLength(1);
    });

    it('fails an event without reports', () => {
      expect(validate([])).toMatchObject({
        failures: [{ entryId: 'e2', reason: 'no_reports' }],
        noContentIds: [],
      });
    });

    it('accepts prose without reports as having no content', () => {
      expect(validate([], other({ origin: 'prose' }))).toMatchObject({
        failures: [],
        noContentIds: ['e2'],
      });
    });
  });

  describe('rooms, places and equipment', () => {
    it.each([
      ['named in the text', ['204', '215']],
      ['only in the room field', ['309']],
      ['none', []],
    ])('accepts rooms %s', (_name, rooms) => {
      expect(failureOf(reportOnOther({ rooms }))).toEqual([]);
    });

    it.each([
      ['not mentioned', '999'],
      ['part of a longer number', '21'],
      ['empty', ''],
    ])('rejects a room that is %s', (_name, room) => {
      expect(failureOf(reportOnOther({ rooms: ['204', room] }))).toEqual([
        { entryId: 'e2', reason: 'room_not_found' },
      ]);
    });

    it('finds a room number written against Chinese text', () => {
      const entry = other({ text: '保险箱在208房打不开了' });

      expect(failureOf(reportOnOther({ outcomeQuote: '打不开了', rooms: ['208'] }), entry)).toEqual([]);
    });

    it('accepts a place and equipment from the text, whatever the capitals', () => {
      expect(failureOf(reportOnOther({ location: 'Lobby', equipment: 'Scanner' }))).toEqual([]);
    });

    it.each([
      ['equipment', { equipment: 'printer' }, 'equipment_not_found'],
      ['blank equipment', { equipment: '' }, 'equipment_not_found'],
      ['a place', { location: 'rooftop bar' }, 'location_not_found'],
    ])('rejects %s that the text does not name', (_name, changes, reason) => {
      expect(failureOf(reportOnOther(changes))).toEqual([{ entryId: 'e2', reason }]);
    });
  });

  describe('numbers that code will calculate with', () => {
    it.each<[string, Partial<Fact>]>([
      ['a deadline', { kind: 'deadline_hours', quote: 'within 48 hours', value: '48' }],
      ['a length of stay', { quote: 'Stays 4 nights', date: { kind: 'nights', value: '4' } }],
      ['a fact without a number', { quote: 'scanner offline' }],
    ])('accepts %s that is in its quote', (_name, fact) => {
      expect(failureOf(withFact(fact))).toEqual([]);
    });

    it.each<[string, Partial<Fact>]>([
      ['a different deadline', { kind: 'deadline_hours', quote: 'within 48 hours', value: '24' }],
      ['part of the deadline', { kind: 'deadline_hours', quote: 'within 48 hours', value: '4' }],
      ['a deadline from elsewhere in the text', { kind: 'deadline_hours', quote: 'Submit within', value: '48' }],
      ['a deadline without a number', { kind: 'deadline_hours', quote: 'within 48 hours', value: null }],
      ['a different length of stay', { quote: 'Stays 4 nights', date: { kind: 'nights', value: '5' } }],
    ])('rejects %s', (_name, fact) => {
      expect(failureOf(withFact(fact))).toEqual([{ entryId: 'e2', reason: 'number_not_in_quote' }]);
    });

    it('checks the day of a calendar date', () => {
      const entry = other({ text: 'Scanner offline. Leaves Saturday 30 May.' });
      const leaving = (value: string) =>
        reportOnOther({
          outcomeQuote: 'Scanner offline',
          rooms: [],
          facts: [makeFact({ quote: 'Saturday 30 May', date: { kind: 'calendar', value } })],
        });

      expect(failureOf(leaving('05-30'), entry)).toEqual([]);
      expect(failureOf(leaving('05-31'), entry)).toEqual([
        { entryId: 'e2', reason: 'number_not_in_quote' },
      ]);
    });

    it('cannot check a number written as a word, and accepts it', () => {
      const entry = other({ text: 'Scanner offline. Stays four nights.' });
      const report = reportOnOther({
        outcomeQuote: 'Scanner offline',
        rooms: [],
        facts: [makeFact({ quote: 'Stays four nights', date: { kind: 'nights', value: '4' } })],
      });

      expect(failureOf(report, entry)).toEqual([]);
    });
  });

  it('drops every report of an entry when one of them fails', () => {
    const { reports, failures } = validate([reportOnOther(), reportOnOther({ outcomeQuote: 'x' })]);

    expect(reports.map(({ id }) => id)).toEqual(['e1#0']);
    expect(failures).toHaveLength(1);
  });

  describe('links', () => {
    const link = (fromEntryId: string, fromReport: number, toEntryId: string, toReport: number) => ({
      fromEntryId, fromReport, toEntryId, toReport,
    });

    it('turns positions into report IDs', () => {
      expect(validate([reportOnOther()], other(), [link('e2', 0, 'e1', 0)]).links).toEqual([
        { from: 'e2#0', to: 'e1#0' },
      ]);
    });

    it.each([
      ['a position that does not exist', link('e2', 7, 'e1', 0)],
      ['a fraction', link('e2', 0.5, 'e1', 0)],
      ['an unknown entry', link('made-up', 0, 'e1', 0)],
      ['itself', link('e1', 0, 'e1', 0)],
    ])('drops a link to %s', (_name, badLink) => {
      expect(validate([reportOnOther()], other(), [badLink]).links).toEqual([]);
    });

    it('drops a link to an entry that failed', () => {
      const failed = reportOnOther({ outcomeQuote: 'invented' });

      expect(validate([failed], other(), [link('e2', 0, 'e1', 0)]).links).toEqual([]);
    });
  });
});
