import type { Fact } from '../schemas/extraction.js';
import { isGuestMessage } from './guest-message.js';
import type { LogEntry } from './normalize-entries.js';
import type { Report, ReportLink } from './validate-extraction.js';

// One issue, followed across nights.
export interface Thread {
  // The ID of its first report.
  id: string;
  // In timeline order.
  reports: Report[];
  rooms: string[];
  guest: string | null;
  possiblyRelatedTo: string[];
}

// Matters that belong to one guest, not to the room.
const GUEST_MATTERS = new Set<Fact['kind']>([
  'deposit',
  'refund',
  'invoice',
  'departure',
  'stay_record',
  'essential_locked',
]);

const FINISHED = new Set<Report['outcome']>(['resolved', 'routine_done']);

// The model only suggests links. A link counts when the reports share something concrete.
export function canLink(a: Report, b: Report): boolean {
  return (
    a.rooms.some((room) => b.rooms.includes(room)) ||
    namesSameThing(a.location, b.location) ||
    (a.rooms.length === 0 && b.rooms.length === 0 && namesSameThing(a.equipment, b.equipment)) ||
    legalDuties(a).some((duty) => legalDuties(b).includes(duty))
  );
}

// Expects the reports in timeline order.
export function buildThreads(
  reports: Report[],
  links: ReportLink[],
  entries: LogEntry[],
): Thread[] {
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const reportById = new Map(reports.map((report) => [report.id, report]));
  const entryOf = (report: Report) => entryById.get(report.entryId);

  const suggested = links.flatMap(({ from, to }) => {
    const a = reportById.get(from);
    const b = reportById.get(to);
    return a && b && a.entryId !== b.entryId ? [{ a, b }] : [];
  });
  const isAccepted = ({ a, b }: { a: Report; b: Report }) =>
    canMerge(a, entryOf(a)) &&
    canMerge(b, entryOf(b)) &&
    canLink(a, b);

  const position = new Map(reports.map(({ id }, index) => [id, index]));
  const byPosition = (a: Report | undefined, b: Report | undefined) =>
    (position.get(a?.id ?? '') ?? 0) - (position.get(b?.id ?? '') ?? 0);

  let groups = reports.map((report) => [report]);
  for (const { a, b } of sortLinks(suggested.filter(isAccepted), byPosition)) {
    const merged = mergeGroups(groups, a, b);
    // Checked for the whole thread, because an entry that names nobody can connect two guests.
    const joined = merged.at(-1) ?? [];
    if (!mixesGuests(joined, (report) => entryOf(report)?.guest ?? null)) groups = merged;
  }
  groups = joinLegalDuties(groups, reports, (report) => canMerge(report, entryOf(report)));

  const ordered = groups
    .map((group) => [...group].sort(byPosition))
    .sort(([a], [b]) => byPosition(a, b));

  return ordered.map((group) => ({
    id: group[0]?.id ?? '',
    reports: group,
    rooms: [...new Set(group.flatMap(({ rooms }) => rooms))],
    guest: findOnlyGuest(group.map((report) => entryOf(report)?.guest ?? null)),
    possiblyRelatedTo: findPossiblyRelated(group, ordered, suggested),
  }));
}

// Timeline order, so the result does not depend on the order in which the model wrote the links.
function sortLinks(
  links: { a: Report; b: Report }[],
  byPosition: (a: Report, b: Report) => number,
): { a: Report; b: Report }[] {
  return links
    .map(({ a, b }) => (byPosition(a, b) <= 0 ? { a, b } : { a: b, b: a }))
    .sort((first, second) => byPosition(first.b, second.b) || byPosition(first.a, second.a));
}

// Undated text has no place in the sequence, and a guest must not be able to close an issue.
function canMerge(report: Report, entry: LogEntry | undefined): boolean {
  return entry !== undefined && entry.instant !== null && !isGuestMessage(report, entry);
}

function mixesGuests(reports: Report[], guestOf: (report: Report) => string | null): boolean {
  const guests = new Set(reports.map(guestOf).filter((guest) => guest !== null));
  const isGuestMatter = reports.some(({ facts }) => facts.some(({ kind }) => GUEST_MATTERS.has(kind)));
  return guests.size > 1 && isGuestMatter;
}

// Puts the merged group last.
function mergeGroups(groups: Report[][], a: Report, b: Report): Report[][] {
  const holdsEither = (group: Report[]) => group.includes(a) || group.includes(b);
  return [...groups.filter((group) => !holdsEither(group)), groups.filter(holdsEither).flat()];
}

// The model often misses that two outstanding reports are the same duty, so code joins them.
function joinLegalDuties(
  groups: Report[][],
  reports: Report[],
  isMergeable: (report: Report) => boolean,
): Report[][] {
  let joined = groups;

  reports.forEach((report, index) => {
    if (report.outcome !== 'open' || !isMergeable(report)) return;
    const earlierReports = reports.slice(0, index);

    for (const duty of legalDuties(report)) {
      const isUnfinished = (group: Report[]) =>
        hasOpenWork(group.filter((other) => earlierReports.includes(other)));
      const match = earlierReports.find(
        (other) =>
          other.outcome === 'open' &&
          isMergeable(other) &&
          legalDuties(other).includes(duty) &&
          joined.some((group) => group.includes(other) && isUnfinished(group)),
      );
      if (match) joined = mergeGroups(joined, match, report);
    }
  });
  return joined;
}

// True when some room of an open report was not dealt with later. Expects timeline order.
function hasOpenWork(reports: Report[]): boolean {
  return reports.some((report, index) => {
    if (report.outcome !== 'open') return false;
    const fixes = reports.slice(index + 1).filter(({ outcome }) => FINISHED.has(outcome));
    const coversEverything = fixes.some(({ rooms }) => rooms.length === 0);
    if (coversEverything) return false;
    if (report.rooms.length === 0) return fixes.length === 0;
    return !report.rooms.every((room) => fixes.some(({ rooms }) => rooms.includes(room)));
  });
}

function legalDuties({ facts }: Report): string[] {
  return facts.flatMap(({ kind, value }) =>
    kind === 'legal_duty' && value ? [value.trim().toLowerCase()] : [],
  );
}

// "scanner" and "Immigration scanner" name the same thing, but "bar" and "barber shop" do not.
function namesSameThing(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  const [first, second] = [asWords(a), asWords(b)];
  if (first.trim() === '' || second.trim() === '') return false;
  return first.includes(second) || second.includes(first);
}

function asWords(text: string): string {
  return ` ${(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')} `;
}

function findOnlyGuest(guests: (string | null)[]): string | null {
  const [guest, ...others] = new Set(guests.filter((name) => name !== null));
  return guest !== undefined && others.length === 0 ? guest : null;
}

function findPossiblyRelated(
  group: Report[],
  groups: Report[][],
  suggested: { a: Report; b: Report }[],
): string[] {
  const partners = suggested.flatMap(({ a, b }) => {
    if (group.includes(a)) return [b];
    return group.includes(b) ? [a] : [];
  });
  return groups
    .filter((other) => other !== group && other.some((report) => partners.includes(report)))
    .map(([first]) => first?.id ?? '');
}
