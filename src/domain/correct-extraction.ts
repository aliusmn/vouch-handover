import type { Extraction } from '../schemas/extraction.js';
import {
  entryIdOf,
  reportId,
  type DraftFailure,
  type FailureReason,
  type ValidatedExtraction,
} from './validate-extraction.js';

// What the model should do again for one entry.
export interface Correction {
  entryId: string;
  reason: FailureReason | DraftFailure['reason'];
  // Model text. Never log it.
  details: string[];
}

type ExtractedEntry = Extraction['entries'][number];

export function listCorrections({ failures, draftFailures }: ValidatedExtraction): Correction[] {
  return [
    ...failures.map(({ entryId, reason }) => ({ entryId, reason, details: [] })),
    ...draftFailures.map(({ reportId, reason, details }) => ({
      entryId: entryIdOf(reportId),
      reason,
      details,
    })),
  ];
}

// Takes from the second answer only what was asked for: whole entries whose evidence failed, and
// new wording for reports whose text failed. Everything already proven stays as it was.
export function applyCorrections(
  first: Extraction,
  second: Extraction,
  { failures, draftFailures }: ValidatedExtraction,
): Extraction {
  const failedIds = new Set(failures.map(({ entryId }) => entryId));
  const replacements = second.entries.filter(({ entryId }) => failedIds.has(entryId));
  const replacedIds = new Set(replacements.map(({ entryId }) => entryId));
  const badReportIds = new Set(draftFailures.map(({ reportId }) => reportId));

  return {
    entries: [
      ...first.entries
        .filter(({ entryId }) => !replacedIds.has(entryId))
        .map((entry) => replaceTexts(entry, second, badReportIds)),
      ...replacements,
    ],
    links: combineLinks(first.links, second.links, replacedIds),
  };
}

// A link points to a position in an entry's reports, and a replaced entry may list them in another
// order. Its old links are therefore dropped as soon as the second answer gives new ones.
function combineLinks(
  first: Extraction['links'],
  second: Extraction['links'],
  replacedIds: Set<string>,
): Extraction['links'] {
  const touches = ({ fromEntryId, toEntryId }: Extraction['links'][number], ids: Set<string>) =>
    ids.has(fromEntryId) || ids.has(toEntryId);
  const added = second.filter((link) => touches(link, replacedIds));
  const relinkedIds = new Set(
    added
      .flatMap(({ fromEntryId, toEntryId }) => [fromEntryId, toEntryId])
      .filter((id) => replacedIds.has(id)),
  );
  return [...first.filter((link) => !touches(link, relinkedIds)), ...added];
}

function replaceTexts(
  entry: ExtractedEntry,
  second: Extraction,
  badReportIds: Set<string>,
): ExtractedEntry {
  const answer = second.entries.find(({ entryId }) => entryId === entry.entryId);
  // With another number of reports, we cannot tell which new text belongs to which report.
  if (answer?.reports.length !== entry.reports.length) return entry;

  return {
    ...entry,
    reports: entry.reports.map((report, index) => {
      const better = answer.reports[index];
      const isBad = badReportIds.has(reportId(entry.entryId, index));
      return better && isBad
        ? { ...report, summary: better.summary, action: better.action }
        : report;
    }),
  };
}
