import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { extractionSchema, parseExtraction } from '../../src/schemas/extraction.js';
import { makeFact, makeReport } from '../fixtures/builders.js';

const link = { fromEntryId: 'e1', fromReport: 0, toEntryId: 'e2', toReport: 0 };
const extraction = (report: object, links: object[] = []) => ({
  entries: [{ entryId: 'e1', reports: [report] }],
  links,
});

const without = (source: object, field: string) =>
  Object.fromEntries(Object.entries(source).filter(([key]) => key !== field));

function failureReason(output: unknown): string {
  const result = parseExtraction(output);
  if (result.ok) throw new Error('Expected the output to be rejected');
  return result.reason;
}

describe('parseExtraction', () => {
  describe('accepts', () => {
    it('a complete output, unchanged', () => {
      const report = makeReport({
        action: 'Call the plumber.',
        location: 'lobby',
        equipment: 'scanner',
        facts: [
          makeFact({ date: { kind: 'relative_day', value: '1' } }),
          makeFact({ kind: 'deadline_hours', quote: 'within 24 hours', value: '24' }),
        ],
      });
      const output = extraction(report, [link]);

      expect(parseExtraction(output)).toEqual({ ok: true, value: output });
    });

    it('several reports in one entry', () => {
      const output = {
        entries: [{ entryId: 'e1', reports: [makeReport(), makeReport({ outcome: 'resolved' })] }],
        links: [],
      };

      expect(parseExtraction(output).ok).toBe(true);
    });

    it('an entry with nothing to report', () => {
      expect(parseExtraction({ entries: [{ entryId: 'e1', reports: [] }], links: [] }).ok).toBe(true);
    });

    it.each(['open', 'resolved', 'routine_done', 'information', 'assumed_resolved'])(
      'outcome %s',
      (outcome) => {
        expect(parseExtraction(extraction({ ...makeReport(), outcome })).ok).toBe(true);
      },
    );

    it.each([
      'active_safety_risk', 'declined_help', 'legal_duty', 'deadline_hours', 'essential_locked',
      'departure', 'scheduled', 'check_in', 'deposit', 'refund', 'invoice', 'stay_record',
      'tool_instruction', 'unidentified_guest',
    ])('fact kind %s', (kind) => {
      const report = { ...makeReport(), facts: [{ ...makeFact(), kind }] };

      expect(parseExtraction(extraction(report)).ok).toBe(true);
    });

    it.each(['relative_day', 'weekday', 'calendar', 'nights', 'clock'])('date kind %s', (kind) => {
      const report = { ...makeReport(), facts: [{ ...makeFact(), date: { kind, value: '1' } }] };

      expect(parseExtraction(extraction(report)).ok).toBe(true);
    });
  });

  describe('rejects', () => {
    it.each(['state', 'priority', 'flags', 'refs'])(
      'a report that tries to decide "%s"',
      (field) => {
        expect(parseExtraction(extraction({ ...makeReport(), [field]: 'act' })).ok).toBe(false);
      },
    );

    it('an extra field at the top or on an entry', () => {
      const valid = extraction(makeReport());
      const entry = { entryId: 'e1', reports: [], priority: 'act' };

      expect(parseExtraction({ ...valid, allClear: true }).ok).toBe(false);
      expect(parseExtraction({ ...valid, entries: [entry] }).ok).toBe(false);
    });

    it.each([
      ['outcome', { ...makeReport(), outcome: 'all_clear' }, 'entries[0].reports[0].outcome'],
      ['fact kind', { ...makeReport(), facts: [{ ...makeFact(), kind: 'approval' }] }, 'entries[0].reports[0].facts[0].kind'],
      ['date kind', { ...makeReport(), facts: [{ ...makeFact(), date: { kind: 'soon', value: '1' } }] }, 'facts[0].date'],
    ])('an unknown %s, naming where', (_name, report, path) => {
      expect(failureReason(extraction(report))).toContain(path);
    });

    it.each(Object.keys(makeReport()))('a report without %s', (field) => {
      expect(failureReason(extraction(without(makeReport(), field)))).toContain(field);
    });

    it.each(Object.keys(makeFact()))('a fact without %s', (field) => {
      const report = { ...makeReport(), facts: [without(makeFact(), field)] };

      expect(failureReason(extraction(report))).toContain(field);
    });

    it('a numeric room, without converting it', () => {
      expect(failureReason(extraction({ ...makeReport(), rooms: [101] }))).toContain('rooms[0]');
    });

    it.each([null, undefined, 'text', [], {}])('output that is not an extraction: %j', (output) => {
      expect(parseExtraction(output).ok).toBe(false);
    });
  });

  it('never repeats model or log text in the reason', () => {
    const report = { ...makeReport({ summary: 'Sam Example is angry.' }), outcome: 'secret text' };
    const reason = failureReason(extraction({ ...report, 'made up key': 1 }));

    expect(reason).not.toMatch(/Sam|secret|made up/);
  });
});

describe('the JSON schema sent to the model', () => {
  type SchemaNode = Record<string, unknown>;
  const collect = (node: unknown): SchemaNode[] => {
    if (Array.isArray(node)) return node.flatMap(collect);
    if (typeof node !== 'object' || node === null) return [];
    return [node as SchemaNode, ...Object.values(node).flatMap(collect)];
  };
  const nodes = collect(z.toJSONSchema(extractionSchema));
  const objects = nodes.filter(({ type }) => type === 'object');

  it('closes every object and requires every field', () => {
    expect(objects.length).toBeGreaterThan(4);
    for (const { properties, required, additionalProperties } of objects) {
      expect(additionalProperties).toBe(false);
      expect(required).toEqual(Object.keys(properties as object));
    }
  });

  it('uses no keyword that structured outputs reject', () => {
    const rejected = ['oneOf', 'not', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'maxItems'];

    for (const node of nodes) {
      expect(Object.keys(node).filter((key) => rejected.includes(key))).toEqual([]);
    }
  });

  it('has no field for state or priority', () => {
    const names = objects.flatMap(({ properties }) => Object.keys(properties as object));

    expect(names).toContain('outcome');
    expect(names).not.toContain('state');
    expect(names).not.toContain('priority');
  });
});
