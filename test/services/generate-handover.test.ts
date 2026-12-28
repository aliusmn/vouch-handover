import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtractedReport, Extraction } from '../../src/schemas/extraction.js';
import type { HandoverRequest } from '../../src/schemas/handover-request.js';
import { ModelFailedError, ModelTimeoutError, NoValidEntriesError } from '../../src/services/errors.js';
import type { ExtractionInput } from '../../src/services/extraction-model.js';
import { generateHandover } from '../../src/services/generate-handover.js';
import { FakeExtractionModel, fails, neverAnswers } from '../fakes/fake-extraction-model.js';
import { assembleSample } from '../fixtures/assemble.js';
import { makeFact, makeReport } from '../fixtures/builders.js';
import { sampleExtraction } from '../fixtures/sample-extraction.js';
import { sampleRequest } from '../fixtures/sample-request.js';

const request = sampleRequest('2026-05-30');
const perfect = assembleSample('2026-05-30').handover;
const TIMEOUT_MS = 120_000;

const answerFor = ({ entries }: ExtractionInput) => sampleExtraction(entries.map(({ id }) => id));
const generate = (model: FakeExtractionModel, from: HandoverRequest = request) =>
  generateHandover(from, { model, timeoutMs: TIMEOUT_MS });

// Changes the answer for one entry and leaves the others alone.
const change =
  (entryId: string, edit: (report: ExtractedReport) => ExtractedReport) =>
  (input: ExtractionInput): Extraction => {
    const { entries, links } = answerFor(input);
    return {
      entries: entries.map((entry) =>
        entry.entryId === entryId ? { ...entry, reports: entry.reports.map(edit) } : entry,
      ),
      links,
    };
  };
const badQuote = (entryId: string) => change(entryId, (report) => ({ ...report, outcomeQuote: 'invented' }));
const badSummary = (entryId: string) => change(entryId, (report) => ({ ...report, summary: 'Peter owes 999.' }));
const leaveOut = (entryId: string) => (input: ExtractionInput): Extraction => {
  const { entries, links } = answerFor(input);
  return {
    entries: entries.filter((entry) => entry.entryId !== entryId),
    links: links.filter((link) => ![link.fromEntryId, link.toEntryId].includes(entryId)),
  };
};
// Answers only for the entries that need a correction, with the links that touch them.
const onlyCorrections = (input: ExtractionInput): Extraction => {
  const wanted = new Set(input.corrections.map(({ entryId }) => entryId));
  const { entries, links } = answerFor(input);
  return {
    entries: entries.filter(({ entryId }) => wanted.has(entryId)),
    links: links.filter((link) => wanted.has(link.fromEntryId) || wanted.has(link.toEntryId)),
  };
};

const itemWith = (ref: string, { handover }: Awaited<ReturnType<typeof generate>>) =>
  handover.items.find(({ refs }) => refs.includes(ref));
const codesOf = (item: ReturnType<typeof itemWith>) => item?.flags.map(({ code }) => code);

describe('generateHandover', () => {
  describe('when all goes well', () => {
    it('asks the model once and returns the complete handover', async () => {
      const model = new FakeExtractionModel(answerFor);
      const result = await generate(model);

      expect(result.handover).toEqual(perfect);
      expect(model.calls).toHaveLength(1);
      expect(model.calls[0]?.corrections).toEqual([]);
      expect(result.decisions).toHaveLength(result.handover.items.length);
      expect(result.counts).toEqual({ received: 37, droppedAfterCutoff: 0, undated: 0, failedValidation: 0 });
    });

    it('never shows a late entry to the model', async () => {
      const model = new FakeExtractionModel(answerFor);
      await generate(model, sampleRequest('2026-05-29'));
      const sent = JSON.stringify(model.calls[0]?.entries);

      expect(model.calls[0]?.entries).toHaveLength(28);
      expect(sent).not.toMatch(/evt_00(14|18|19|2[0-3]|25|26)/);
      expect(sent).not.toMatch(/48 hours|parcel|cracked basin/);
    });
  });

  describe('when there is nothing to read', () => {
    it.each<[string, Partial<HandoverRequest>, string]>([
      ['an empty feed', { events: [], proseText: '' }, 'No input received; verify the feed.'],
      ['only entries after the cutoff', { morningDate: '2026-05-01' }, 'Nothing was received that is dated to the shift ending on 2026-05-01; verify the feed.'],
    ])('does not call the model for %s', async (_name, changes, warning) => {
      const model = new FakeExtractionModel();
      const { handover } = await generate(model, { ...request, ...changes });

      expect(model.calls).toHaveLength(0);
      expect(handover).toMatchObject({ items: [], warnings: [warning] });
    });
  });

  describe('when a call fails', () => {
    it.each<[string, (input: ExtractionInput) => unknown]>([
      ['the provider fails', fails],
      ['the answer has the wrong shape', () => ({ allClear: true })],
      ['the answer is not an object', () => 'all clear'],
    ])('tries once more if %s', async (_name, firstAnswer) => {
      const model = new FakeExtractionModel(firstAnswer, answerFor);

      expect((await generate(model)).handover).toEqual(perfect);
      expect(model.calls).toHaveLength(2);
      expect(model.calls[1]?.corrections).toEqual([]);
    });

    it.each<[string, (input: ExtractionInput) => unknown]>([
      ['the provider fails twice', fails],
      ['the answer has the wrong shape twice', () => ({ entries: 'none' })],
    ])('gives an error, not an empty handover, if %s', async (_name, answer) => {
      const model = new FakeExtractionModel(answer, answer);

      await expect(generate(model)).rejects.toBeInstanceOf(ModelFailedError);
      expect(model.calls).toHaveLength(2);
    });
  });

  describe('when some entries fail validation', () => {
    it('asks again for those entries only, says what was wrong, and shows the others as context', async () => {
      const model = new FakeExtractionModel(badQuote('evt_0023'), onlyCorrections);
      const { handover, counts } = await generate(model);

      expect(handover).toEqual(perfect);
      expect(counts.failedValidation).toBe(0);
      expect(model.calls).toHaveLength(2);
      expect(model.calls[1]?.corrections).toEqual([
        { entryId: 'evt_0023', reason: 'quote_not_found', details: [] },
      ]);
      expect(model.calls[1]?.entries).toHaveLength(37);
    });

    it('can still link an entry that was missing at first', async () => {
      const model = new FakeExtractionModel(leaveOut('evt_0024'), onlyCorrections);

      expect((await generate(model)).handover).toEqual(perfect);
      expect(model.calls[1]?.corrections).toMatchObject([{ entryId: 'evt_0024', reason: 'missing_entry' }]);
    });

    it('shows the original text if the entry fails again, and counts it', async () => {
      const model = new FakeExtractionModel(badQuote('evt_0023'), badQuote('evt_0023'));
      const result = await generate(model);

      expect(codesOf(itemWith('evt_0023', result))).toEqual(['needs_review']);
      expect(result.handover.items).toHaveLength(perfect.items.length);
      expect(result.counts.failedValidation).toBe(1);
      expect(result.failures).toEqual([{ entryId: 'evt_0023', reason: 'quote_not_found' }]);
      expect(model.calls).toHaveLength(2);
    });

    it.each<[string, (input: ExtractionInput) => unknown]>([
      ['fails', fails],
      ['has the wrong shape', () => null],
    ])('keeps the valid entries if the correction call %s', async (_name, second) => {
      const result = await generate(new FakeExtractionModel(badQuote('evt_0023'), second));

      expect(codesOf(itemWith('evt_0023', result))).toEqual(['needs_review']);
      expect(result.handover.items).toHaveLength(perfect.items.length);
    });

    describe('and the new answer lists the issues of an entry in another order', () => {
      const event = (id: string, timestamp: string, description: string) => ({
        id, timestamp, type: 'note', room: '309', guest: 'Ann Example', description, status: 'pending',
      });
      const twoIssues: HandoverRequest = {
        hotel: request.hotel, proseText: '', morningDate: '2026-03-11',
        events: [
          event('a', '2026-03-09T23:00:00+08:00', 'No deposit.'),
          event('b', '2026-03-10T23:00:00+08:00', 'Still unpaid. Name differs.'),
        ],
      };
      const deposit = (outcomeQuote: string, summary: string) =>
        makeReport({ rooms: ['309'], outcomeQuote, summary, facts: [makeFact({ kind: 'deposit', quote: outcomeQuote })] });
      const nameDiffers = makeReport({ rooms: ['309'], outcomeQuote: 'Name differs', summary: 'The name differs.' });
      const link = (fromReport: number) => ({ fromEntryId: 'b', fromReport, toEntryId: 'a', toReport: 0 });
      const firstAnswer = (secondEntry: ExtractedReport[]): Extraction => ({
        entries: [
          { entryId: 'a', reports: [deposit('No deposit', 'No deposit was paid.')] },
          { entryId: 'b', reports: secondEntry },
        ],
        links: [link(0)],
      });
      const unpaid = deposit('Still unpaid', 'The deposit is still unpaid.');
      const textsOf = async (first: Extraction, second: Extraction) => {
        const { handover } = await generate(new FakeExtractionModel(() => first, () => second), twoIssues);
        return handover.items.map(({ refs, text }) => [refs.join('+'), text]);
      };

      it('uses the new links, so two issues are not merged', async () => {
        const first = firstAnswer([deposit('invented', 'Unpaid.'), nameDiffers]);
        const second = { entries: [{ entryId: 'b', reports: [nameDiffers, unpaid] }], links: [link(1)] };

        expect((await textsOf(first, second)).sort()).toEqual([
          ['a+b', 'Room 309: The deposit is still unpaid.'],
          ['b', 'Room 309: The name differs.'],
        ]);
      });

      it('keeps the first links when the new answer gives none', async () => {
        const first = firstAnswer([deposit('invented', 'Unpaid.')]);
        const second = { entries: [{ entryId: 'b', reports: [unpaid] }], links: [] };

        expect(await textsOf(first, second)).toEqual([['a+b', 'Room 309: The deposit is still unpaid.']]);
      });
    });

    it('ignores answers about entries it did not ask for', async () => {
      const model = new FakeExtractionModel(badQuote('evt_0023'), badQuote('evt_0022'));
      const result = await generate(model);

      expect(result.handover).toEqual(perfect);
    });
  });

  describe('when only a summary or action fails', () => {
    it('asks for a better text and names the unsupported details', async () => {
      const model = new FakeExtractionModel(badSummary('evt_0014'), onlyCorrections);

      expect((await generate(model)).handover).toEqual(perfect);
      expect(model.calls[1]?.corrections).toEqual([
        { entryId: 'evt_0014', reason: 'unsupported_detail', details: ['999'] },
      ]);
    });

    it('takes only the new text, and keeps the facts and links that were already proven', async () => {
      const losesFacts = (input: ExtractionInput): Extraction => {
        const { entries } = onlyCorrections(input);
        return {
          entries: entries.map((entry) => ({
            ...entry,
            reports: entry.reports.map((report) => ({ ...report, facts: [], outcome: 'resolved' as const })),
          })),
          links: [],
        };
      };

      expect((await generate(new FakeExtractionModel(badSummary('evt_0014'), losesFacts))).handover).toEqual(perfect);
    });

    it.each<[string, (input: ExtractionInput) => unknown]>([
      ['is still wrong', badSummary('evt_0014')],
      ['has an invented quote and a wrong text', (input) => change('evt_0014', () => ({
        outcomeQuote: 'invented', outcome: 'open', rooms: [], location: null, equipment: null, facts: [], summary: 'Peter owes 999.', action: null,
      }))(input)],
      ['has no reports', (input) => ({ ...onlyCorrections(input), entries: [{ entryId: 'evt_0014', reports: [] }] })],
      ['never comes', fails],
    ])('shows the original text with the first facts if the new answer %s', async (_name, second) => {
      const result = await generate(new FakeExtractionModel(badSummary('evt_0014'), second));
      const good = perfect.items.find(({ refs }) => refs.includes('evt_0014'));

      expect(itemWith('evt_0014', result)).toMatchObject({
        refs: good?.refs, state: good?.state, priority: 'act',
        text: expect.stringContaining('Log entry from 30 May 2026, 00:45') as string,
      });
      expect(codesOf(itemWith('evt_0014', result))).toContain('needs_review');
      expect(result.counts.failedValidation).toBe(0);
    });
  });

  describe('when nothing can be validated', () => {
    const allBad = (input: ExtractionInput): Extraction => ({ ...answerFor(input), entries: [] });

    it('gives an error', async () => {
      await expect(generate(new FakeExtractionModel(allBad, allBad))).rejects.toBeInstanceOf(NoValidEntriesError);
      await expect(generate(new FakeExtractionModel(allBad, fails))).rejects.toBeInstanceOf(NoValidEntriesError);
    });

    it('does not give an error when only the summaries fail', async () => {
      const allSummariesBad = (input: ExtractionInput): Extraction => {
        const { entries, links } = answerFor(input);
        return {
          entries: entries.map((entry) => ({
            ...entry, reports: entry.reports.map((report) => ({ ...report, summary: 'Peter owes 999.' })),
          })),
          links,
        };
      };
      const { handover } = await generate(new FakeExtractionModel(allSummariesBad, allSummariesBad));

      expect(handover.items).toHaveLength(perfect.items.length);
    });
  });

  describe('time limit', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const after =
      (ms: number, answer: (input: ExtractionInput) => unknown) => async (input: ExtractionInput) => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        return answer(input);
      };

    it('stops waiting, tells the model to stop, and does not try again', async () => {
      const model = new FakeExtractionModel(neverAnswers, answerFor);
      const outcome = expect(generate(model)).rejects.toBeInstanceOf(ModelTimeoutError);
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS);

      await outcome;
      expect(model.calls).toHaveLength(1);
      expect(model.calls[0]?.signal.aborted).toBe(true);
    });

    it('covers both attempts together', async () => {
      const model = new FakeExtractionModel(after(100_000, fails), after(30_000, answerFor));
      const outcome = expect(generate(model)).rejects.toBeInstanceOf(ModelTimeoutError);
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS);

      await outcome;
      expect(model.calls).toHaveLength(2);
    });

    it('keeps the valid entries when it runs out during the correction', async () => {
      const model = new FakeExtractionModel(after(60_000, badQuote('evt_0023')), neverAnswers);
      const pending = generate(model);
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS);

      expect(codesOf(itemWith('evt_0023', await pending))).toEqual(['needs_review']);
    });

    it('leaves no timer running after success', async () => {
      await generate(new FakeExtractionModel(answerFor));

      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
