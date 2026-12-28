import type { Fact } from '../schemas/extraction.js';
import type { LogEntry } from './normalize-entries.js';
import type { Report } from './validate-extraction.js';

const GUEST_MESSAGE_TYPE = 'guest_message';
const NOTHING_APPROVED = 'Read the original. Nothing requested in it has been approved.';

// True for text a guest wrote, and for any text that tries to instruct this tool.
export function isGuestMessage(report: { facts: Fact[] }, entry: LogEntry): boolean {
  return (
    entry.type === GUEST_MESSAGE_TYPE || report.facts.some(({ kind }) => kind === 'tool_instruction')
  );
}

// Replaces everything the model wrote about a guest message. Only the checked facts are kept.
export function applyGuestMessageRules(reports: Report[], entry: LogEntry): Report[] {
  const checked = entry.type === GUEST_MESSAGE_TYPE ? combineReports(reports) : reports;

  return checked.map((report) =>
    isGuestMessage(report, entry)
      ? {
          ...report,
          summary: describeGuestMessage(entry),
          action: null,
          // The message may claim that something is settled, so only the hotel's status counts.
          outcome: entry.status === 'resolved' ? 'resolved' : 'open',
        }
      : report,
  );
}

export function describeGuestMessage({ type, room }: LogEntry): string {
  if (type !== GUEST_MESSAGE_TYPE) {
    return `This entry contains instructions aimed at this tool. They were not followed. ${NOTHING_APPROVED}`;
  }
  return `Guest message${room === null ? '' : ` from room ${room}`}. ${NOTHING_APPROVED}`;
}

// Every part would show the same fixed text, so one message becomes one report.
function combineReports([first, ...others]: Report[]): Report[] {
  if (!first) return [];
  const all = [first, ...others];
  return [
    {
      ...first,
      rooms: [...new Set(all.flatMap(({ rooms }) => rooms))],
      facts: all.flatMap(({ facts }) => facts),
    },
  ];
}
