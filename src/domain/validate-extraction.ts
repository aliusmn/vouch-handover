import type { ExtractedReport, Extraction, Fact } from '../schemas/extraction.js';
import { blankToNull, isBlank } from './blank-text.js';
import { findUnsupportedDetails } from './check-draft.js';
import { applyGuestMessageRules, isGuestMessage } from './guest-message.js';
import type { LogEntry } from './normalize-entries.js';

// A report whose evidence was found in its entry.
export interface Report extends Omit<ExtractedReport, 'summary'> {
  id: string;
  entryId: string;
  // Null when the drafted text failed its check. The source excerpt is shown instead.
  summary: string | null;
}

export interface ReportLink {
  from: string;
  to: string;
}

// Fixed codes, so a reason can be logged without leaking log text.
export type FailureReason =
  | 'missing_entry'
  | 'duplicate_entry'
  | 'no_reports'
  | 'quote_not_found'
  | 'room_not_found'
  | 'location_not_found'
  | 'equipment_not_found'
  | 'number_not_in_quote';

export interface EntryFailure {
  entryId: string;
  reason: FailureReason;
}

export interface DraftFailure {
  reportId: string;
  reason: 'blank_summary' | 'unsupported_detail';
  // Model text, useful for asking the model again. Never log it.
  details: string[];
}

export interface ValidatedExtraction {
  reports: Report[];
  draftFailures: DraftFailure[];
  noContentIds: string[];
  failures: EntryFailure[];
  links: ReportLink[];
  unknownEntryCount: number;
}

type ExtractedEntry = Extraction['entries'][number];

export function validateExtraction(
  extraction: Extraction,
  entries: LogEntry[],
): ValidatedExtraction {
  const reports: Report[] = [];
  const noContentIds: string[] = [];
  const failures: EntryFailure[] = [];
  const draftFailures: DraftFailure[] = [];
  const knownGuests = entries.flatMap(({ guest }) => guest ?? []);

  for (const entry of entries) {
    const answers = extraction.entries.filter(({ entryId }) => entryId === entry.id);
    const reason = findFailure(entry, answers);
    const extracted = answers[0]?.reports ?? [];

    if (reason) failures.push({ entryId: entry.id, reason });
    else if (extracted.length === 0) noContentIds.push(entry.id);
    else {
      const checked = checkDrafts(extracted, entry, knownGuests);
      reports.push(...applyGuestMessageRules(checked.reports, entry));
      draftFailures.push(...checked.draftFailures);
    }
  }

  const sentIds = new Set(entries.map(({ id }) => id));
  return {
    reports,
    draftFailures,
    noContentIds,
    failures,
    links: resolveLinks(extraction.links, new Set(reports.map(({ id }) => id))),
    unknownEntryCount: extraction.entries.filter(({ entryId }) => !sentIds.has(entryId)).length,
  };
}

// Removes drafted text that fails its check, and keeps everything else in the report.
function checkDrafts(
  extracted: ExtractedReport[],
  entry: LogEntry,
  knownGuests: string[],
): Pick<ValidatedExtraction, 'reports' | 'draftFailures'> {
  const draftFailures: DraftFailure[] = [];

  const reports = extracted.map((report, index): Report => {
    const id = reportId(entry.id, index);
    // The draft of a guest message is never used, so there is nothing to correct in it.
    const failure = isGuestMessage(report, entry) ? null : checkDraft(report, entry, knownGuests);
    if (!failure) return { ...report, action: blankToNull(report.action), id, entryId: entry.id };

    draftFailures.push({ reportId: id, ...failure });
    return { ...report, summary: null, action: null, id, entryId: entry.id };
  });
  return { reports, draftFailures };
}

function checkDraft(
  { summary, action }: ExtractedReport,
  entry: LogEntry,
  knownGuests: string[],
): Omit<DraftFailure, 'reportId'> | null {
  if (isBlank(summary)) return { reason: 'blank_summary', details: [] };

  const details = [summary, action ?? ''].flatMap((draft) =>
    findUnsupportedDetails(draft, entry, knownGuests),
  );
  return details.length > 0
    ? { reason: 'unsupported_detail', details: [...new Set(details)] }
    : null;
}

export function reportId(entryId: string, index: number): string {
  return `${entryId}#${String(index)}`;
}

export function entryIdOf(reportId: string): string {
  return reportId.replace(/#\d+$/, '');
}

function findFailure(entry: LogEntry, answers: ExtractedEntry[]): FailureReason | null {
  const [answer, ...repeated] = answers;
  if (!answer) return 'missing_entry';
  if (repeated.length > 0) return 'duplicate_entry';
  if (answer.reports.length === 0) return entry.origin === 'event' ? 'no_reports' : null;

  for (const report of answer.reports) {
    const reason = findUnprovenEvidence(report, entry);
    if (reason) return reason;
  }
  return null;
}

function findUnprovenEvidence(report: ExtractedReport, entry: LogEntry): FailureReason | null {
  const { outcomeQuote, facts, rooms, location, equipment } = report;
  const quotes = [outcomeQuote, ...facts.map(({ quote }) => quote)];
  const text = joinLines(entry.text);

  if (!quotes.every((quote) => !isBlank(quote) && text.includes(joinLines(quote)))) {
    return 'quote_not_found';
  }
  if (!rooms.every((room) => room === entry.room || containsRoom(entry.text, room))) {
    return 'room_not_found';
  }
  if (location !== null && !containsPhrase(text, location)) return 'location_not_found';
  if (equipment !== null && !containsPhrase(text, equipment)) return 'equipment_not_found';
  if (!facts.every(hasNumberFromQuote)) return 'number_not_in_quote';
  return null;
}

// The room must stand alone, so 21 is not found in 215. Chinese text may touch the number.
export function containsRoom(text: string, room: string): boolean {
  if (isBlank(room)) return false;
  const isPartOfWord = (character: string | undefined) => /^[0-9a-z]$/i.test(character ?? '');

  for (let at = text.indexOf(room); at !== -1; at = text.indexOf(room, at + 1)) {
    if (!isPartOfWord(text[at - 1]) && !isPartOfWord(text[at + room.length])) return true;
  }
  return false;
}

function containsPhrase(text: string, phrase: string): boolean {
  return !isBlank(phrase) && text.toLowerCase().includes(joinLines(phrase).toLowerCase());
}

// A line break inside a wrapped sentence is not part of its wording.
function joinLines(text: string): string {
  return text.replace(/\s+/g, ' ');
}

// Code calculates with these numbers, so they must come from the quote itself.
function hasNumberFromQuote({ kind, quote, date, value }: Fact): boolean {
  const numbers = (quote.match(/\d+/g) ?? []).map(Number);

  if (kind === 'deadline_hours') return value !== null && numbers.includes(Number(value));

  // A number written as a word, such as "four nights", cannot be checked here.
  if (numbers.length === 0) return true;
  if (date?.kind === 'nights') return numbers.includes(Number(date.value));
  if (date?.kind === 'calendar') return numbers.includes(Number(date.value.slice(-2)));
  return true;
}

function resolveLinks(links: Extraction['links'], reportIds: Set<string>): ReportLink[] {
  return links
    .map(({ fromEntryId, fromReport, toEntryId, toReport }) => ({
      from: reportId(fromEntryId, fromReport),
      to: reportId(toEntryId, toReport),
    }))
    .filter(({ from, to }) => from !== to && reportIds.has(from) && reportIds.has(to));
}
