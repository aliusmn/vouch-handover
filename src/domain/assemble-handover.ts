import type { HandoverRequest } from '../schemas/handover-request.js';
import type { Flag, HandoverItem, HandoverResponse, Source } from '../schemas/handover-response.js';
import { buildThreads, type Thread } from './build-threads.js';
import { checkDeadlines } from './check-deadlines.js';
import { collectFlags, dependsOnDeparture, findDateUnknown } from './collect-flags.js';
import { composeItemText, describeLoggedAt, nameRooms, quoteEntry } from './compose-text.js';
import {
  computeState,
  evaluateReport,
  findOpenRooms,
  type HandoverContext,
} from './compute-state.js';
import { decidePriority, PRIORITY_RULES, type PriorityRule } from './decide-priority.js';
import { findDeparture, hasLeftThisShift } from './find-departure.js';
import { describeGuestMessage, isGuestMessage } from './guest-message.js';
import { formatDate, shiftWindow } from './hotel-time.js';
import type { LogEntry, Timeline } from './normalize-entries.js';
import type { Report, ValidatedExtraction } from './validate-extraction.js';

// Why an item looks the way it does, for the logs. Contains no log or model text.
export interface ItemDecision extends Pick<HandoverItem, 'refs' | 'state' | 'priority'> {
  rule: PriorityRule | 'needs_review';
  flags: Flag['code'][];
}

const DATE_FLAGS: Flag['code'][] = ['ambiguous_date', 'outcome_unknown'];

interface DecidedItem {
  item: HandoverItem;
  rule: ItemDecision['rule'];
}

export interface AssembleInput {
  request: HandoverRequest;
  timeline: Timeline;
  validated: ValidatedExtraction;
}

export function assembleHandover({ request, timeline, validated }: AssembleInput): {
  handover: HandoverResponse;
  decisions: ItemDecision[];
} {
  const { morningDate, hotel } = request;
  const { entries } = timeline;
  const context: HandoverContext = {
    reports: validated.reports,
    entries,
    window: shiftWindow(morningDate, hotel.timezone),
    timezone: hotel.timezone,
  };
  const failedIds = new Set(validated.failures.map(({ entryId }) => entryId));
  const noContentIds = new Set(validated.noContentIds);

  const decided = [
    ...buildThreads(validated.reports, validated.links, entries).map((thread) =>
      buildItem(thread, context),
    ),
    ...entries.filter(({ id }) => failedIds.has(id)).map((entry) => buildFallbackItem(entry, context)),
  ].sort(byUrgency);

  const items = decided.map(({ item }) => item);
  const refs = new Set(items.flatMap((item) => item.refs));
  const unplaced = entries.filter(({ id }) => !refs.has(id) && !noContentIds.has(id));

  return {
    handover: {
      morningDate,
      items,
      sources: Object.fromEntries(
        entries.filter(({ id }) => refs.has(id)).map((entry) => [entry.id, toSource(entry, request)]),
      ),
      otherText: [
        ...timeline.otherText,
        ...entries.filter(({ id }) => noContentIds.has(id)).map(({ id, text }) => ({ id, text })),
      ],
      warnings: [
        ...timeline.warnings,
        ...unplaced.map(({ id }) => `Entry ${id} could not be placed in the handover.`),
      ],
    },
    decisions: decided.map(({ item, rule }) => ({
      refs: item.refs,
      state: item.state,
      priority: item.priority,
      rule,
      flags: item.flags.map(({ code }) => code),
    })),
  };
}

function buildItem(thread: Thread, context: HandoverContext): DecidedItem {
  const state = computeState(thread, context);
  const departure = findDeparture(thread, context);
  const departureDates = departure.dates;
  const deadlines = checkDeadlines(thread, context);
  const { priority, rule } = decidePriority(
    thread,
    { state, departureDates, hasLeftThisShift: hasLeftThisShift(thread, context) },
    context,
  );
  const { text, shownReports } = composeItemText(
    thread,
    { isOpen: state.isOpen, extraSentences: deadlines.sentences },
    context,
  );
  const flags = collectFlags(thread, { state, departureDates, shownReports }, context);

  const isUrgentByDate = rule === 'guest_leaving';
  const hasDateFlag = flags.some(({ code }) => DATE_FLAGS.includes(code));
  // An entry that only gives a departure date is evidence when that date changed the result.
  const usesDeparture =
    isUrgentByDate || (hasDateFlag && dependsOnDeparture(thread, context));
  const action = state.isOpen ? findAction(thread, shownReports, context) : null;

  return {
    rule,
    item: {
      // Says why the item is urgent, unless a flag already explains the date.
      text: isUrgentByDate && !hasDateFlag ? `${text} ${describeDeparture(departureDates)}` : text,
      priority,
      state: state.state,
      refs: collectRefs(thread, [...(usesDeparture ? departure.refs : []), ...deadlines.refs], context),
      ...(action === null ? {} : { action }),
      flags,
      lastUpdated: state.lastUpdated,
    },
  };
}

// The entries of the issue and those that support a calculation, in timeline order.
function collectRefs(
  { reports }: Thread,
  supportingRefs: string[],
  { entries }: HandoverContext,
): string[] {
  const refs = new Set([...reports.map(({ entryId }) => entryId), ...supportingRefs]);
  return entries.filter(({ id }) => refs.has(id)).map(({ id }) => id);
}

function describeDeparture(dates: string[]): string {
  return `The guest is due to leave on ${dates.map(formatDate).join(' or ')}.`;
}

// The latest open report counts: "repair the aircon" is out of date once a repair is booked. If it
// does not cover every open room, the other shown reports add what their rooms still need.
function findAction(
  thread: Thread,
  shownReports: Report[],
  context: HandoverContext,
): string | null {
  const isOpen = (report: Report) => evaluateReport(report, context)?.isOpen === true;
  const latest = thread.reports.findLast(isOpen);
  const openRooms = findOpenRooms(thread, context);
  if (!latest || openRooms.every((room) => latest.rooms.includes(room))) {
    return latest?.action ?? null;
  }

  const actions = shownReports.filter(isOpen).flatMap(({ action, rooms }) =>
    action === null ? [] : [nameRooms(action, rooms.filter((room) => openRooms.includes(room)))],
  );
  return actions.length > 0 ? actions.join(' ') : null;
}

// For an entry without validated facts. Only its date and status are used.
function buildFallbackItem(entry: LogEntry, context: HandoverContext): DecidedItem {
  const { timezone } = context;
  const report: Report = {
    id: entry.id,
    entryId: entry.id,
    outcome: entry.status === 'resolved' ? 'resolved' : 'open',
    outcomeQuote: '',
    rooms: [],
    location: null,
    equipment: null,
    facts: [],
    summary: null,
    action: null,
  };
  const { state, isOpen, lastUpdated } = computeState(
    { id: entry.id, reports: [report], rooms: [], guest: null, possiblyRelatedTo: [] },
    { ...context, reports: [report] },
  );
  const text = isGuestMessage(report, entry)
    ? describeGuestMessage(entry)
    : nameRooms(quoteEntry(entry, timezone), entry.room === null ? [] : [entry.room]);

  return {
    rule: 'needs_review',
    item: {
      text,
      priority: isOpen ? 'pending' : 'fyi',
      state,
      refs: [entry.id],
      flags: [
        ...findDateUnknown(lastUpdated),
        {
          code: 'needs_review',
          message: 'This entry could not be processed automatically. Check the original.',
        },
      ],
      lastUpdated,
    },
  };
}

function toSource(entry: LogEntry, { events, hotel }: HandoverRequest): Source {
  return {
    text: entry.text,
    room: entry.room,
    guest: entry.guest,
    loggedAt: describeLoggedAt(entry, hotel.timezone),
    status: events.find(({ id }) => id === entry.id)?.status ?? null,
  };
}

// Act, pending, fyi, then what was finished before tonight. Within a group, the more serious
// rule comes first, then the latest news.
function byUrgency(a: DecidedItem, b: DecidedItem): number {
  return (
    groupOf(a) - groupOf(b) ||
    ruleOrder(a) - ruleOrder(b) ||
    (b.item.lastUpdated ?? '').localeCompare(a.item.lastUpdated ?? '')
  );
}

function groupOf({ item }: DecidedItem): number {
  return item.state === 'resolved_earlier' ? 3 : ['act', 'pending', 'fyi'].indexOf(item.priority);
}

// Entries that need review come first in their group.
function ruleOrder({ rule }: DecidedItem): number {
  return rule === 'needs_review' ? -1 : PRIORITY_RULES.indexOf(rule);
}
