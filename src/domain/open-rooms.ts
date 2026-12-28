import type { Report } from './validate-extraction.js';

// The rooms of an issue that still need work. An issue without a room uses NO_ROOM.
export type OpenRooms = ReadonlySet<string>;

const NO_ROOM = '';

export function updateOpenRooms(openRooms: OpenRooms, report: Report, isOpen: boolean): OpenRooms {
  if (isOpen) return new Set([...openRooms, ...(report.rooms.length > 0 ? report.rooms : [NO_ROOM])]);
  if (!isFinished(report)) return openRooms;

  // A fix that names no room covers the whole issue.
  if (report.rooms.length === 0) return new Set();
  return new Set([...openRooms].filter((room) => room !== NO_ROOM && !report.rooms.includes(room)));
}

export function isFinished({ outcome }: Report): boolean {
  return outcome === 'resolved' || outcome === 'routine_done';
}
