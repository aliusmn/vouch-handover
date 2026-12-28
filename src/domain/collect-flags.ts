import type { Fact } from '../schemas/extraction.js';
import type { Flag } from '../schemas/handover-response.js';
import type { Thread } from './build-threads.js';
import { evaluateReport, type HandoverContext, type ThreadState } from './compute-state.js';
import { findRelevantReports, GUEST_BUSINESS } from './decide-priority.js';
import { formatDate, hotelDate } from './hotel-time.js';
import { resolveDates } from './resolve-dates.js';
import type { Report } from './validate-extraction.js';

export interface FlagInput {
  state: ThreadState;
  departureDates: string[];
  // The reports whose text the manager sees.
  shownReports: Report[];
}

const NEEDS_REVIEW: Flag = {
  code: 'needs_review',
  message: 'The summary could not be checked against the log, so the original text is shown.',
};

// Messages are written by code. They may name entries and dates, but never repeat log text.
export function collectFlags(thread: Thread, input: FlagInput, context: HandoverContext): Flag[] {
  const { state, departureDates, shownReports } = input;
  // Questions about an issue end when it is closed.
  const openFlags = state.isOpen
    ? [
        findReopened(state),
        findContradiction(thread, state, context),
        findIncomplete(thread, context),
        findDepartureFlag(thread, state, departureDates, context),
        findMissedPlan(thread, state, context),
        ...findDateUnknown(state.lastUpdated),
        findNotConfirmed(thread, context),
      ]
    : [];

  return [
    ...openFlags,
    findPossiblyRelated(thread),
    findSuspiciousContent(thread),
    shownReports.some(({ summary }) => summary === null) ? NEEDS_REVIEW : null,
  ].filter((flag) => flag !== null);
}

function findReopened({ reopened }: ThreadState): Flag | null {
  if (!reopened) return null;
  return {
    code: 'reopened',
    message: 'This was reported as settled before, and has come up again.',
  };
}

function findContradiction(
  thread: Thread,
  { reopened }: ThreadState,
  context: HandoverContext,
): Flag | null {
  const evaluated = thread.reports.map((report) => ({
    report,
    outcome: evaluateReport(report, context),
  }));
  const mismatched = evaluated.filter(({ outcome }) => outcome?.conflictsWithStatus);
  const doneAt = evaluated.findIndex(
    ({ report, outcome }) => report.outcome === 'routine_done' && !outcome?.isOpen,
  );
  const done = evaluated[doneAt];
  const isDisputed = !reopened && evaluated.slice(doneAt + 1).some(({ outcome }) => outcome?.isOpen);

  const sentences = [
    ...(mismatched.length > 0
      ? [
          `The status does not match the text in: ${nameEntries(mismatched.map(({ report }) => report))}. Check which is right.`,
        ]
      : []),
    ...(done && isDisputed
      ? [`A later entry disagrees with ${done.report.entryId}, which reported this as done.`]
      : []),
  ];
  return sentences.length > 0 ? { code: 'contradiction', message: sentences.join(' ') } : null;
}

function findIncomplete(thread: Thread, { entries }: HandoverContext): Flag | null {
  const hasRoom =
    thread.rooms.length > 0 ||
    thread.reports.some(({ entryId }) => entries.find(({ id }) => id === entryId)?.room);
  if (hasRoom || thread.guest !== null) return null;

  if (hasFact(thread.reports, 'unidentified_guest')) {
    return {
      code: 'incomplete',
      message: 'The log does not say which guest or room this is about.',
    };
  }
  const hasPlace = thread.reports.some(
    ({ location, equipment }) => location !== null || equipment !== null,
  );
  return hasPlace ? null : { code: 'incomplete', message: 'The log does not say where this is.' };
}

// A locked passport or unfinished business matters most when the guest leaves.
export function dependsOnDeparture(thread: Thread, context: HandoverContext): boolean {
  return hasFact(findRelevantReports(thread, context), ...GUEST_BUSINESS, 'essential_locked');
}

function findDepartureFlag(
  thread: Thread,
  { lastUpdated }: ThreadState,
  dates: string[],
  context: HandoverContext,
): Flag | null {
  const [first] = dates;
  const last = dates.at(-1);
  if (!dependsOnDeparture(thread, context)) return null;
  if (first === undefined || last === undefined) return null;

  const morning = hotelDate(context.window.end, context.timezone);
  const hasPassed = (date: string) =>
    date < morning || (date === morning && leavesBeforeCutoff(findRelevantReports(thread, context), morning, context));
  const names = dates.map(formatDate).join(' or ');

  if (hasPassed(last)) {
    const wasUpdatedLater = lastUpdated !== null && lastUpdated > last;
    return wasUpdatedLater
      ? null
      : {
          code: 'outcome_unknown',
          message: `The guest was expected to leave on ${names}, and no outcome is recorded.`,
        };
  }
  if (dates.length === 1) return null;
  const passed = hasPassed(first)
    ? ' The first date has passed, and no outcome is recorded.'
    : '';
  return { code: 'ambiguous_date', message: `The guest may leave on ${names}.${passed}` };
}

// True when a report gives a departure time on this morning that is not after the cutoff.
function leavesBeforeCutoff(
  reports: Report[],
  morning: string,
  { entries, window, timezone }: HandoverContext,
): boolean {
  return reports.some(({ entryId, facts }) => {
    const entry = entries.find(({ id }) => id === entryId);
    return facts.some(({ kind, date }) => {
      if (!entry || kind !== 'departure' || date?.kind !== 'clock') return false;
      const time = date.value.trim().padStart(5, '0');
      return (
        resolveDates(date, entry, timezone).includes(morning) &&
        Date.parse(`${morning}T${time}:00${timezone}`) <= window.end
      );
    });
  });
}

// Planned work counts only until the next news about the issue.
function findMissedPlan(
  thread: Thread,
  { lastUpdated }: ThreadState,
  { entries, window, timezone }: HandoverContext,
): Flag | null {
  const latest = thread.reports.at(-1);
  const entry = entries.find(({ id }) => id === latest?.entryId);
  const plan = latest?.facts.find(({ kind }) => kind === 'scheduled')?.date;
  if (!entry || !plan) return null;

  const dates = resolveDates(plan, entry, timezone);
  const last = dates.at(-1);
  if (last === undefined || lastUpdated === null || lastUpdated > last) return null;
  if (last >= hotelDate(window.end, timezone)) return null;
  return {
    code: 'outcome_unknown',
    message: `This was planned for ${dates.map(formatDate).join(' or ')}, and no outcome is recorded.`,
  };
}

export function findDateUnknown(lastUpdated: string | null): Flag[] {
  if (lastUpdated !== null) return [];
  return [
    {
      code: 'date_unknown',
      message: 'No date could be read for this text. It may be old, or from after this shift.',
    },
  ];
}

function findNotConfirmed(thread: Thread, context: HandoverContext): Flag | null {
  const lastOpen = thread.reports.findLast((report) => evaluateReport(report, context)?.isOpen);
  if (lastOpen?.outcome !== 'assumed_resolved') return null;
  return {
    code: 'not_confirmed',
    message: 'Staff assumed this was resolved, but nobody confirmed it.',
  };
}

function findPossiblyRelated({ possiblyRelatedTo }: Thread): Flag | null {
  if (possiblyRelatedTo.length === 0) return null;
  // A thread is named after its first report, such as "e1#0" for entry "e1".
  const entryIds = possiblyRelatedTo.map((id) => id.replace(/#\d+$/, ''));
  return {
    code: 'possibly_related',
    message: `This may be connected to: ${[...new Set(entryIds)].join(', ')}.`,
  };
}

function findSuspiciousContent({ reports }: Thread): Flag | null {
  if (!hasFact(reports, 'tool_instruction')) return null;
  return {
    code: 'suspicious_content',
    message:
      'This text contains instructions aimed at this tool. They were not followed, and nothing in it is approved.',
  };
}

function hasFact(reports: Report[], ...wanted: Fact['kind'][]): boolean {
  return reports.some(({ facts }) => facts.some(({ kind }) => wanted.includes(kind)));
}

function nameEntries(reports: Report[]): string {
  return [...new Set(reports.map(({ entryId }) => entryId))].join(', ');
}
