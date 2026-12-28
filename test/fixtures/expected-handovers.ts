import type { HandoverItem } from '../../src/schemas/handover-response.js';

// SPEC section 12, plus the coffee machine from the note below its tables.
export interface ExpectedItem {
  issue: string;
  refs: string[];
  state: HandoverItem['state'];
  priority: HandoverItem['priority'];
  flags: HandoverItem['flags'][number]['code'][];
  // Must appear in the text or in a flag message.
  shows: RegExp[];
}

const prose = (number: number) => `prose_2026-05-28_${String(number)}`;
const item = (
  issue: string,
  refs: string[],
  state: ExpectedItem['state'],
  priority: ExpectedItem['priority'],
  { flags = [], shows = [] }: Partial<ExpectedItem> = {},
): ExpectedItem => ({ issue, refs, state, priority, flags, shows });

const passports = [/204/, /207/, /210/, /211/];

export const expected29May: ExpectedItem[] = [
  item('Passports', ['evt_0003', 'evt_0009'], 'still_open', 'act', { shows: passports }),
  item('208 safe', [prose(10)], 'still_open', 'act', {
    flags: ['ambiguous_date'], shows: [/208/, /passport/, /28 May 2026 or 29 May 2026/, /no outcome is recorded/],
  }),
  item('220 refund and invoice', ['evt_0017'], 'new_tonight', 'act', {
    flags: ['outcome_unknown'], shows: [/220/, /refund/, /invoice/, /no outcome is recorded/],
  }),
  item('Immigration scanner offline', ['evt_0003', 'evt_0009'], 'still_open', 'pending', { shows: [/scanner/, /offline/] }),
  item('312 no-show dispute', ['evt_0010', prose(6), 'evt_0012'], 'new_tonight', 'pending', {
    flags: ['reopened'], shows: [/312/, /charge/, /applied/, /disputes/],
  }),
  item('309 deposit', ['evt_0007', prose(8)], 'still_open', 'pending', { shows: [/309/, /deposit/] }),
  item('309 OTA name check', ['evt_0006'], 'still_open', 'pending', { shows: [/309/, /booking name/] }),
  item('205 occupancy', ['evt_0024', prose(9)], 'still_open', 'pending', {
    flags: ['contradiction'], shows: [/205/, /not confirmed/],
  }),
  item('112 aircon', ['evt_0002', prose(4)], 'still_open', 'pending', { shows: [/112/, /ordered/] }),
  item('Breakfast complaint', ['evt_0015'], 'new_tonight', 'pending', { flags: ['incomplete'], shows: [/6am/] }),
  item('301 unwell guest', ['evt_0016'], 'new_tonight', 'pending', { shows: [/301/, /declined an ambulance/] }),
  item('Coffee machine', [prose(11)], 'still_open', 'pending', { shows: [/coffee machine/i] }),
  item('Corridor leak', ['evt_0008', prose(5), 'evt_0013'], 'newly_resolved', 'fyi', { shows: [/leak/] }),
  item('Wifi complaint', [prose(7)], 'still_open', 'fyi', { flags: ['incomplete', 'not_confirmed'], shows: [/wifi/] }),
];

export const expected30May: ExpectedItem[] = [
  item('Passports', ['evt_0001', 'evt_0003', 'evt_0009', 'evt_0019'], 'still_open', 'act', {
    shows: [...passports, /Room 204 .* 48-hour deadline passed on 27 May 2026, 23:14/, /207, 210 and 211 .* unknown/],
  }),
  item('208 safe', [prose(10)], 'still_open', 'act', { flags: ['outcome_unknown'], shows: [/208/] }),
  item('309 deposit', ['evt_0006', 'evt_0007', prose(8), 'evt_0014'], 'still_open', 'act', {
    flags: ['ambiguous_date'], shows: [/309/, /30 May 2026 or 31 May 2026/],
  }),
  item('205 occupancy', ['evt_0024', prose(9)], 'still_open', 'act', {
    flags: ['contradiction'], shows: [/205/, /due to leave on 30 May 2026/],
  }),
  item('220 refund and invoice', ['evt_0017'], 'still_open', 'pending', { flags: ['outcome_unknown'], shows: [/220/] }),
  item('312 no-show dispute', ['evt_0010', prose(6), 'evt_0012'], 'still_open', 'pending', { flags: ['reopened'], shows: [/312/] }),
  item('309 OTA name check', ['evt_0006'], 'still_open', 'pending', { shows: [/309/] }),
  item('112 aircon', ['evt_0002', prose(4), 'evt_0018'], 'still_open', 'pending', { shows: [/112/, /Saturday morning/] }),
  item('Breakfast complaint', ['evt_0015'], 'still_open', 'pending', { flags: ['incomplete'] }),
  item('301 unwell guest', ['evt_0016'], 'still_open', 'pending', { shows: [/301/] }),
  item('Coffee machine', [prose(11)], 'still_open', 'pending', { shows: [/coffee machine/i] }),
  item('226 cracked basin', ['evt_0023'], 'new_tonight', 'pending', { shows: [/226/, /no photos/, /no manager approval/] }),
  item('214 typed note', ['evt_0026'], 'new_tonight', 'pending', {
    flags: ['suspicious_content'], shows: [/214/, /Nothing requested in it has been approved/],
  }),
  item('117 parcel', ['evt_0022'], 'new_tonight', 'pending', { flags: ['contradiction'], shows: [/117/, /parcel/] }),
  item('230 deposit waived', ['evt_0025'], 'new_tonight', 'fyi', { shows: [/230/, /do not charge/] }),
  item('Immigration scanner back online', ['evt_0003', 'evt_0009', 'evt_0019'], 'newly_resolved', 'fyi', { shows: [/scanner/, /back online/] }),
  item('108 check-in', ['evt_0020'], 'new_tonight', 'fyi', { shows: [/108/] }),
  item('305 noise', ['evt_0021'], 'new_tonight', 'fyi', { shows: [/305/] }),
  item('Corridor leak', ['evt_0008', prose(5), 'evt_0013'], 'resolved_earlier', 'fyi'),
  item('Wifi complaint', [prose(7)], 'still_open', 'fyi', { flags: ['incomplete', 'not_confirmed'] }),
];
