import { assembleHandover } from '../../src/domain/assemble-handover.js';
import { normalizeEntries } from '../../src/domain/normalize-entries.js';
import { validateExtraction } from '../../src/domain/validate-extraction.js';
import type { Extraction } from '../../src/schemas/extraction.js';
import type { HandoverRequest } from '../../src/schemas/handover-request.js';
import { sampleExtraction } from './sample-extraction.js';
import { sampleRequest } from './sample-request.js';

// Runs the whole path without a model: the extraction is given.
export function assemble(
  request: HandoverRequest,
  extract: (entryIds: string[]) => Extraction,
): ReturnType<typeof assembleHandover> & { validated: ReturnType<typeof validateExtraction> } {
  const timeline = normalizeEntries(request);
  const extraction = extract(timeline.entries.map(({ id }) => id));
  const validated = validateExtraction(extraction, timeline.entries);
  return { ...assembleHandover({ request, timeline, validated }), validated };
}

export function assembleSample(
  morningDate: string,
  change: (extraction: Extraction) => Extraction = (extraction) => extraction,
) {
  return assemble(sampleRequest(morningDate), (ids) => change(sampleExtraction(ids)));
}
