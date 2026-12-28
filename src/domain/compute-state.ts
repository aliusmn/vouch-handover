import type { Thread } from './build-threads.js';
import { hotelDate, isInShift, type ShiftWindow } from './hotel-time.js';
import type { LogEntry } from './normalize-entries.js';
import { updateOpenRooms, type OpenRooms } from './open-rooms.js';
import type { Report } from './validate-extraction.js';

export type State = 'new_tonight' | 'still_open' | 'newly_resolved' | 'resolved_earlier';

export interface ThreadState {
  state: State;
  isOpen: boolean;
  reopened: boolean;
  lastUpdated: string | null;
}

// Everything known about the chosen morning.
export interface HandoverContext {
  reports: Report[];
  entries: LogEntry[];
  window: ShiftWindow;
  timezone: string;
}

export interface EffectiveOutcome {
  isOpen: boolean;
  conflictsWithStatus: boolean;
}

// Combines what the text says with the entry's status. When they disagree, the issue stays open.
export function effectiveOutcome(
  report: Report,
  entry: LogEntry,
  entryReports: Report[],
): EffectiveOutcome {
  if (isOutstanding(report)) {
    const saysOpen = report.outcome === 'open';
    return { isOpen: true, conflictsWithStatus: saysOpen && entry.status === 'resolved' };
  }

  // An open status belongs to the outstanding part of the entry, if there is one.
  const isStillOpen = entry.status === 'open' && !entryReports.some(isOutstanding);
  return {
    isOpen: isStillOpen,
    conflictsWithStatus: isStillOpen && report.outcome !== 'information',
  };
}

// Looks up the entry of a report and combines the two. Null if the entry is unknown.
export function evaluateReport(
  report: Report,
  { reports, entries }: HandoverContext,
): EffectiveOutcome | null {
  const entry = entries.find(({ id }) => id === report.entryId);
  if (!entry) return null;
  return effectiveOutcome(
    report,
    entry,
    reports.filter(({ entryId }) => entryId === entry.id),
  );
}

export function computeState(thread: Thread, context: HandoverContext): ThreadState {
  const { window, timezone } = context;
  const steps = datedSteps(thread, context);
  const [first] = steps;
  const last = steps.at(-1);

  // Without a date we cannot show that the issue is new or finished.
  if (!first || !last) {
    return { state: 'still_open', isOpen: true, reopened: false, lastUpdated: null };
  }

  const { openRooms, openedAt, closedAt, reopened } = followIssue(steps);
  const isOpen = openRooms.size > 0;
  const isTonight = (instant: number | null) => instant !== null && isInShift(instant, window);

  const findState = (): State => {
    if (isTonight(openedAt ?? first.instant)) return 'new_tonight';
    if (isOpen) return 'still_open';
    return isTonight(closedAt) ? 'newly_resolved' : 'resolved_earlier';
  };

  return { state: findState(), isOpen, reopened, lastUpdated: hotelDate(last.instant, timezone) };
}

// The rooms that still need work, in the order they were first reported.
export function findOpenRooms(thread: Thread, context: HandoverContext): string[] {
  const { openRooms } = followIssue(datedSteps(thread, context));
  return thread.rooms.filter((room) => openRooms.has(room));
}

interface Step {
  report: Report;
  instant: number;
  isOpen: boolean;
}

function datedSteps(thread: Thread, context: HandoverContext): Step[] {
  return thread.reports.flatMap((report) => {
    const instant = context.entries.find(({ id }) => id === report.entryId)?.instant ?? null;
    const outcome = evaluateReport(report, context);
    return outcome && instant !== null ? [{ report, instant, isOpen: outcome.isOpen }] : [];
  });
}

interface IssueHistory {
  openRooms: OpenRooms;
  // When the issue was last opened. Null if it was never open.
  openedAt: number | null;
  closedAt: number | null;
  reopened: boolean;
}

function followIssue(steps: Step[]): IssueHistory {
  let openRooms: OpenRooms = new Set();
  let openedAt: number | null = null;
  let closedAt: number | null = null;
  let wasSettled = false;
  let reopened = false;

  for (const { report, instant, isOpen } of steps) {
    const wasOpen = openRooms.size > 0;
    openRooms = updateOpenRooms(openRooms, report, isOpen);

    if (!wasOpen && openRooms.size > 0) {
      openedAt = instant;
      reopened = wasSettled;
    } else if (wasOpen && openRooms.size === 0) {
      closedAt = instant;
      wasSettled = true;
      reopened = false;
    } else if (!wasOpen && report.outcome === 'resolved') {
      // Logged as already settled. A finished routine task, such as a check-in, does not count.
      wasSettled = true;
    }
  }

  return { openRooms, openedAt, closedAt, reopened };
}

// A staff assumption is not a resolution.
function isOutstanding({ outcome }: Report): boolean {
  return outcome === 'open' || outcome === 'assumed_resolved';
}
