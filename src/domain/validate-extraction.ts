import type { ExtractedReport, Extraction, Fact } from '../schemas/extraction.js';
import type { LogEntry } from './normalize-entries.js';

// A report whose evidence was found in its entry.
export interface Report extends ExtractedReport {
  id: string;
  entryId: string;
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

export interface ValidatedExtraction {
  reports: Report[];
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

  for (const entry of entries) {
    const answers = extraction.entries.filter(({ entryId }) => entryId === entry.id);
    const reason = findFailure(entry, answers);
    const extracted = answers[0]?.reports ?? [];

    if (reason) failures.push({ entryId: entry.id, reason });
    else if (extracted.length === 0) noContentIds.push(entry.id);
    else reports.push(...extracted.map((report, index) => identify(report, entry.id, index)));
  }

  const sentIds = new Set(entries.map(({ id }) => id));
  return {
    reports,
    noContentIds,
    failures,
    links: resolveLinks(extraction.links, new Set(reports.map(({ id }) => id))),
    unknownEntryCount: extraction.entries.filter(({ entryId }) => !sentIds.has(entryId)).length,
  };
}

function identify(report: ExtractedReport, entryId: string, index: number): Report {
  return { ...report, id: reportId(entryId, index), entryId };
}

function reportId(entryId: string, index: number): string {
  return `${entryId}#${String(index)}`;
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

  if (!quotes.every((quote) => quote.trim() !== '' && text.includes(joinLines(quote)))) {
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
function containsRoom(text: string, room: string): boolean {
  if (room.trim() === '') return false;
  const isPartOfWord = (character: string | undefined) => /^[0-9a-z]$/i.test(character ?? '');

  for (let at = text.indexOf(room); at !== -1; at = text.indexOf(room, at + 1)) {
    if (!isPartOfWord(text[at - 1]) && !isPartOfWord(text[at + room.length])) return true;
  }
  return false;
}

function containsPhrase(text: string, phrase: string): boolean {
  return phrase.trim() !== '' && text.toLowerCase().includes(joinLines(phrase).toLowerCase());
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
