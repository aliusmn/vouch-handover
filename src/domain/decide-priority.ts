import type { Fact } from '../schemas/extraction.js';
import type { Priority } from '../schemas/handover-response.js';
import type { Thread } from './build-threads.js';
import { evaluateReport, type HandoverContext, type ThreadState } from './compute-state.js';
import { hotelDate } from './hotel-time.js';
import type { Report } from './validate-extraction.js';

// In the order they are applied. The rule that decided goes to the logs.
export const PRIORITY_RULES = [
  'closed',
  'safety_risk',
  'legal_duty',
  'essential_locked',
  'guest_leaving',
  'assumed_resolved',
  'open',
] as const;

export type PriorityRule = (typeof PRIORITY_RULES)[number];

export interface PriorityDecision {
  priority: Priority;
  rule: PriorityRule;
}

export interface PriorityInput {
  state: ThreadState;
  departureDates: string[];
  hasLeftThisShift: boolean;
}

// Unfinished business between the hotel and a guest. It becomes urgent when the guest leaves.
export const GUEST_BUSINESS: Fact['kind'][] = ['deposit', 'refund', 'invoice', 'stay_record'];

// The first rule that matches wins.
export function decidePriority(
  thread: Thread,
  { state, departureDates, hasLeftThisShift }: PriorityInput,
  context: HandoverContext,
): PriorityDecision {
  if (!state.isOpen) return { priority: 'fyi', rule: 'closed' };

  const relevant = findRelevantReports(thread, context);
  const has = (...kinds: Fact['kind'][]) =>
    relevant.some(({ facts }) => facts.some(({ kind }) => kinds.includes(kind)));
  const morning = hotelDate(context.window.end, context.timezone);

  if (hasActiveRisk(relevant)) return { priority: 'act', rule: 'safety_risk' };
  if (has('legal_duty')) return { priority: 'act', rule: 'legal_duty' };
  if (has('essential_locked')) return { priority: 'act', rule: 'essential_locked' };
  const isLeaving = hasLeftThisShift || departureDates.includes(morning);
  if (has(...GUEST_BUSINESS) && isLeaving) {
    return { priority: 'act', rule: 'guest_leaving' };
  }

  const isDated = state.lastUpdated !== null;
  const isOnlyAssumed = thread.reports
    .filter((report) => evaluateReport(report, context)?.isOpen)
    .every(({ outcome }) => outcome === 'assumed_resolved');
  if (isDated && isOnlyAssumed) return { priority: 'fyi', rule: 'assumed_resolved' };
  return { priority: 'pending', rule: 'open' };
}

// Reports whose facts still count. A finished report may mention a deposit or a duty that needs
// nothing more.
export function findRelevantReports(thread: Thread, context: HandoverContext): Report[] {
  return thread.reports.filter(
    (report) => report.outcome === 'information' || evaluateReport(report, context)?.isOpen,
  );
}

// A guest who declined help ends the risk, until a later report describes a new one.
function hasActiveRisk(reports: Report[]): boolean {
  const lastWith = (wanted: Fact['kind']) =>
    reports.findLastIndex(({ facts }) => facts.some(({ kind }) => kind === wanted));
  return lastWith('active_safety_risk') > lastWith('declined_help');
}
