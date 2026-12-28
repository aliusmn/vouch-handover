# Implementation Plan: Night-Shift Handover

> Approved plan. Work one step at a time and mark each step as done here.

## Context

The repo has a brief, an agreed spec and sample data, but no code. This plan builds the
service in small steps. Each step is one commit and passes `npm run check` on its own.
All the logic that decides facts, state and priority is finished and tested against the
spec's expected tables (step 19) before the model is connected (step 25). One throwaway
model call in step 8 tests time and schema fit early.

**Flow:** request → validate → split prose, drop late entries, sort → model extracts quoted
facts → code validates → fixed text for guest messages → threads → state → priority and flags → assemble → response.

## Agreed decisions

The spec leaves these open or in tension. They were accepted with this plan.

1. **Item text.** The model writes one English summary per report (one issue in one entry).
   Code builds the item text from the latest report, plus earlier ones only where they cover
   rooms the latest does not. Each summary is checked against its own entry, so a rejected
   link can never leave wrong text behind. The model never drafts text for a whole item.
   If only a summary or action fails its check, code shows the source excerpt instead and
   keeps the entry's validated facts.
2. **Sources carry extra fields:** `room`, `guest`, `timestamp`, `status`. `evt_0021` is about
   room 305, but its description only mentions 307, so text alone would not prove the item.
3. **Late entries.** Every entry *before the cutoff* ends up in an item, `otherText` or a
   warning. Late entries are only counted in logs.
4. **Supporting refs.** An entry used only for a departure date or check-in time is added to
   `refs` only when it affects the result. So `evt_0006` joins the 309 deposit on 30 May, not 29 May.
5. **Greetings and file introduction** go in a separate response field, `otherText`, never in
   `warnings`. Titles and rules are formatting and are skipped. Nothing vanishes silently.
6. **The model limit is 120 seconds**, with effort `medium`. The trial in step 8 took 53 seconds,
   so 60 left no room for a retry. Step 26 compares `low` effort against the expected tables.
7. **Guest messages use fixed text.** An event of type `guest_message`, or any report with a
   `tool_instruction` fact, gets text written by code and no action. It is never linked to
   another item, so it cannot close or change one.
8. **Mixed entries.** When one entry reports finished and outstanding work, its `status`
   applies only to the outstanding part.
9. **Broken shared equipment is its own item**, separate from the work it blocks. The offline
   scanner is one item; the passport backlog is another.

## Could be left out

Steps 1–31 are the core path. Step 32 (OpenAI) comes last.

| Candidate | Recommendation | What we lose |
|---|---|---|
| `possibly_related` flag (in 13, 18) | Leave out if short of time | A hint between separate items |
| Per-room progress (in 13, 14) | Leave out if short of time | Not needed by the sample. Without it, a partly done multi-room item must stay open |
| Automated browser tests | **Leave out** | Manual checks in step 28 replace them; avoids `jsdom` |
| Numeric (`27/05`) and non-English night headings | **Leave out** | Those nights become `date_unknown`, visibly. Record in DECISIONS.md |

## Approved dependencies

- Runtime: `fastify`, `zod` (v4), `@anthropic-ai/sdk`, `@fastify/static`, `@fastify/rate-limit` (step 23). `openai` only for step 32.
- Dev: `typescript`, `tsx`, `vitest`, `eslint`, `typescript-eslint`, `@types/node`.

## Shared types

```ts
LogEntry   { id, origin: 'event'|'prose', type: string|null, text, instant: number|null, nightEnding: string|null,
             room: string|null, guest: string|null, status: 'open'|'resolved'|null }
Report     { id, entryId, summary: string|null, action: string|null, outcome, outcomeQuote,
             rooms: string[], location: string|null, equipment: string|null, facts: Fact[] }
outcome    'open' | 'resolved' | 'routine_done' | 'information' | 'assumed_resolved'
Fact       { kind, quote, date: DateExpression|null, value: string|null }
fact kind  'active_safety_risk' | 'declined_help' | 'legal_duty' | 'deadline_hours' |
           'essential_locked' | 'departure' | 'scheduled' | 'check_in' |
           'deposit' | 'refund' | 'invoice' | 'stay_record' | 'tool_instruction' |
           'unidentified_guest'
DateExpression { kind: 'relative_day'|'weekday'|'calendar'|'nights'|'clock', value: string }
Thread     { id, reports: Report[], rooms: string[], guest: string|null, possiblyRelatedTo: string[] }
```

A null `summary` means its check failed, so code shows the source excerpt.
A prose entry's `instant` is 07:00 on the morning its night ends. `LogEntry` is a domain type;
request and extraction types come from Zod with `z.infer`.

---

# Part A: Foundation

## Step 1. Project setup and health check (done)
- **Goal:** a server that starts, with types, lint and tests in one command.
- **Files:** `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.build.json`, `eslint.config.js`, `vitest.config.ts`, `src/app.ts`, `src/server.ts`, `src/routes/health.ts`, `test/integration/health.test.ts`
- **Functions:**
  - `buildApp(options: { logger?: boolean }) → FastifyInstance`
  - `registerHealthRoute(app) → void`
- **Tests:** `GET /health` → 200 `{ "status": "ok" }`; unknown route → 404 in the spec's error shape.
- **You check:** `npm run dev`, then curl `/health`. `strict` and `noUncheckedIndexedAccess` are on; lint bans `any` and `!`. `npm run build` puts no tests in `dist`.
- **Commit:** `chore: set up Fastify, TypeScript and health check`

## Step 2. Deploy the health check (done)
- **Goal:** a public URL from the start, so deployment problems show up early.
- **Files:** `README.md` (how to run and deploy, with the Render settings)
- **Tests:** none automated. Run `npm run build` and start from `dist` locally first.
- **You check:** you create the Render service and push. Curl `/health` on the public URL, and note cold-start time. Later pushes to `main` deploy automatically.
- **Commit:** `chore: deploy health check to Render`

## Step 3. Request validation (done)
- **Goal:** accept only valid input, never coerce.
- **Files:** `src/schemas/handover-request.ts`, `test/schemas/handover-request.test.ts`
- **Functions:** `parseHandoverRequest(input: unknown) → { ok: true, value: HandoverRequest } | { ok: false, message }`
- **Tests:**
  - Sample data accepted; null room and guest, extra fields, unknown type and unknown status accepted
  - Each of the four top-level fields missing → message names the field
  - Room as number `123`, `proseText: null`, `events: {}` rejected
  - `2026-02-30` rejected; timestamp without offset or with an impossible date rejected
  - Timezone `Asia/Singapore` and `+25:00` rejected; `-03:30` accepted
  - Duplicate event IDs → message names the ID
- **You check:** messages make sense to someone reading only the response.
- **Commit:** `feat: validate handover request`

## Step 4. Shift window (done)
- **Goal:** one place for "tonight" and all hotel-time formatting.
- **Files:** `src/domain/hotel-time.ts`, `test/domain/hotel-time.test.ts`
- **Functions:**
  - `shiftWindow(morningDate, timezone) → { start: number, end: number }`
  - `isInShift(instant, window) → boolean` (after start, up to and including end)
  - `hotelDate(instant, timezone) → 'YYYY-MM-DD'`
  - `addDays(date, days) → date`; `formatHotelTime(instant, timezone) → string`
- **Tests:** 07:00:00 included, 07:00:01 excluded, previous 07:00 excluded; the same instant written with another offset gives the same result; negative and half-hour offsets; month and year ends; results identical under two different `TZ` values.
- **You check:** no local-time `Date` methods (`getHours`, `getDate`) anywhere.
- **Commit:** `feat: add shift window and hotel time helpers`

## Step 5. Prose parser (done)
- **Goal:** split prose into verbatim entries, each with its night.
- **Files:** `src/domain/parse-prose.ts`, `src/domain/night-heading.ts`, `test/domain/parse-prose.test.ts`
- **Functions:**
  - `parseNightHeading(line, morningDate) → { nightEnding: string|null } | null`
  - `parseProse(text, morningDate) → { entries: { id, text, nightEnding }[], introduction: string[] }`
- **Rules:** two dates in a heading → the last is the morning; one "night of" date → next day; missing year → the year closest to `morningDate`. IDs look like `prose_<date>_<n>`.
- **Tests:**
  - Sample file → one entry per bullet and paragraph, all ending 28 May, each an exact substring
  - Chinese text is unchanged; HTML in text is unchanged
  - Several nights; ISO date heading; 31 Dec → 1 Jan with no year
  - Multi-line bullet stays one entry; Windows line endings
  - The introduction before the first heading is returned separately, verbatim
  - No heading, or an unreadable date → `nightEnding: null`
  - Empty or whitespace text → no entries
- **You check:** compare the sample output with `night-logs.md` by eye. Nothing lost or merged.
- **Commit:** `feat: parse prose logs into dated entries`

## Step 6. One timeline (done)
- **Goal:** merge both formats, drop late entries, report feed problems.
- **Files:** `src/domain/normalize-entries.ts`, `test/domain/normalize-entries.test.ts`
- **Functions:** `normalizeEntries(request) → { entries: LogEntry[], otherText: { id, text }[], warnings: string[], counts: { received, droppedAfterCutoff, undated } }`
- **Tests:**
  - 29 May: no `evt_0014`, `evt_0018`–`evt_0023`, `evt_0025`, `evt_0026`; 30 May: all 26 events
  - Shuffled input gives the same order (the sample is already out of order)
  - A prose night after the chosen morning is dropped
  - `pending` and `unresolved` → open; unknown status → open plus a warning
  - Empty feed → exactly `No input received; verify the feed.`
  - Old entries but none this shift → warning
  - Undated prose is kept and named in a warning
  - The file introduction goes to `otherText` and adds no warning
  - Blank event description → warning naming the event
  - A prose ID that collides with an event ID gets a different ID
- **You check:** no late entry's text can leave this function. This is the cutoff guarantee.
- **Commit:** `feat: normalize events and prose into one timeline`

# Part B: Core logic, no model connected

## Step 7. Model output schema (done)
- **Goal:** fix the contract the model must meet.
- **Files:** `src/schemas/extraction.ts`, `src/schemas/format-path.ts`, `test/schemas/extraction.test.ts`, `test/fixtures/builders.ts` (small `makeEntry`, `makeReport` helpers)
- **Shape:** `{ entries: [{ entryId, reports: [...] }], links: [{ fromEntryId, fromReport, toEntryId, toReport }] }`
- **Functions:** `parseExtraction(output: unknown) → { ok: true, value: Extraction } | { ok: false, reason }`
- **Tests:** a valid example passes; an unknown outcome or fact kind fails; output containing `state` or `priority` fails (strict objects); one entry may hold several reports; `reports: []` is allowed.
- **You check:** no state or priority field. Every field is required, with null for "none", and there are no unions of object shapes. Structured outputs reject `oneOf` and work best this way.
- **Commit:** `feat: define model extraction schema`

## Step 8. Throwaway model trial (script is not committed) (done)
- **Goal:** learn whether the schema and the 60-second limit are realistic before building on them.
- **Files:** a script in a temporary folder outside the repo. Only the results are committed, under this step.
- **Does:** builds the 30 May entries with steps 3–6, sends **one** real call with a short draft prompt and the step 7 schema, and prints the result. Needs your key. The sample contains guest names, and they go to the provider.
- **Record:** model, effort, seconds, input and output tokens, stop reason, whether the schema was accepted, whether `parseExtraction` passed, entries missing, quotes that are not exact.
- **Decide:**
  - Schema rejected or too complex → fix step 7 now, before anything depends on it
  - Over 30 seconds → no room for a full retry in 60. Lower effort, shorten the schema, or raise the limit in SPEC §9
  - Mostly inexact quotes → rethink step 10 before writing it
- **You check:** you agree with the decision. A second call needs your approval.
- **Commit:** `docs: record model trial results`

**Results, 28 December 2026** (one call, 30 May, 37 entries, `claude-sonnet-5-6`, effort `medium`)

| Measure | Result |
|---|---|
| Schema accepted, `parseExtraction` passed | Yes, yes |
| Total time | **52.9 s** (about 21 s before the first text, 32 s writing) |
| Tokens | 6,755 in, 9,553 out, of which 2,881 thinking |
| Stop reason | `end_turn` |
| Quotes that are not exact | 0 of 65, including Chinese |
| Rooms or equipment not in the source | 0 |
| Entries missing | 1 of 37: `evt_0024` |

**Decision:** raise the limit in SPEC §9 to 120 seconds and keep effort `medium`.

What later steps must handle:
- **Step 13:** `evt_0009` was not linked to `evt_0003` for the passports, only through `evt_0019`. On 29 May, `evt_0019` does not exist yet, so the two would stay apart.
- **Step 20:** a correction call for a missing entry must also see the other entries, or it cannot link them. `evt_0024` belongs with the room 205 prose entry.
- **Step 24:** `evt_0022` (parcel still held) came back as `information` instead of `open`, which hides the contradiction. "System was down" became a report of its own.

## Step 9. Dates read from entries (done)
- **Goal:** turn "tomorrow" or "4 nights" into plausible dates, tied to the original entry.
- **Files:** `src/domain/resolve-dates.ts`, `src/domain/calendar-date.ts`, `src/domain/night-heading.ts`, `test/domain/resolve-dates.test.ts`
- **Functions:** `resolveDates(expression, entry, timezone) → string[]` (sorted; empty if unreadable)
- **Rule:** an entry logged between midnight and 07:00, or in prose, may mean the shift's date or the calendar date. Both are kept. Dates before the entry are removed.
- **Tests:**
  - "Tomorrow" at 00:45 on 30 May → 30 and 31 May; at 23:40 on 29 May → 30 May only
  - "Tomorrow" in prose for the night ending 28 May → 28 and 29 May
  - 4 nights from 23:50 on 26 May → 30 May; from 00:30 → two dates
  - Saturday from Friday 29 May 23:40 → 30 May
  - "05:30" logged at 04:50 → the same day; "05:00" logged at 06:00 may mean that day or the next
  - `30 May` with no year; undated entry → no dates; nonsense value → no dates
- **You check:** `morningDate` is not a parameter, so dates cannot drift to the selected morning.
- **Commit:** `feat: resolve relative dates from the original entry`

## Step 10. Quote and coverage checks (done)
- **Goal:** reject anything the model cannot prove.
- **Files:** `src/domain/validate-extraction.ts`, `test/domain/validate-extraction.test.ts`
- **Functions:** `validateExtraction(extraction, entries) → { reports: Report[], noContentIds: string[], failures: { entryId, reason }[], links }`
- **Note:** failures here are failures of *evidence*, so the whole entry fails. Draft failures are handled in step 11.
- **Tests:**
  - Invented, altered or empty quote → that entry fails, the others pass
  - A quote taken from a different entry fails; an exact Chinese quote passes
  - Unknown entry ID ignored and recorded; missing or duplicated entry → failure
  - A room not in the entry's text or room field fails; so does `equipment` that is not in the text
  - `location` must be in the text too; a line break inside a quote does not matter
  - A `deadline_hours` value that is not in its quote fails; so does a length of stay or calendar day that disagrees with a number in its quote
  - An event with no reports fails; prose with no reports goes to `noContentIds`
  - Links to unknown reports are dropped
- **You check:** quotes match exactly, not by similarity. Reasons hold IDs and codes, no log text.
- **Commit:** `feat: validate quotes and entry coverage`

## Step 11. Summary and action checks (done)
- **Goal:** stop invented rooms, names, amounts and dates in the English text, without losing validated facts.
- **Files:** `src/domain/check-draft.ts`, `src/domain/blank-text.ts`, `test/domain/check-draft.test.ts`, plus the call in `validate-extraction.ts`
- **Functions:**
  - `findUnsupportedDetails(draft, entry, knownGuests: string[]) → string[]` (empty means supported)
  - `validateExtraction` also returns `draftFailures: { reportId, reason, details }[]`. The details are model text and must never be logged
- **Rules:** every number, known guest name and mid-sentence capitalised word must appear in the entry's text or fields, and so must any text in another script. Relative day words ("tomorrow", "tonight") are not allowed, because they go stale on later mornings.
- **On failure:** `summary` and `action` become null for that report only. Its facts, outcome, rooms and links are kept, and the entry is not in `failures`.
- **Tests:** wrong room, wrong amount, another entry's guest, invented name, invented date all reported; `SGD 100` vs `100` accepted; room found only in the `room` field accepted; "tomorrow" reported; an English summary of the Chinese 312 entry accepted; a bad summary keeps the facts and outcome; a bad action does the same; other reports in that entry keep their summaries; a bad quote still fails the whole entry.
- **You check:** the limit is honest. It cannot catch "was charged" vs "was not charged".
- **Commit:** `feat: check drafted text against its source`

## Step 12. Guest messages (done)
- **Goal:** nothing a guest writes can become a model-written statement or action.
- **Files:** `src/domain/guest-message.ts`, `test/domain/guest-message.test.ts`, plus the call in `validate-extraction.ts`
- **Functions:**
  - `isGuestMessage(report, entry) → boolean` (event type `guest_message`, or a `tool_instruction` fact)
  - `applyGuestMessageRules(reports, entry) → Report[]` (one report per guest message, fixed summary, `action: null`, outcome from `status` only; prose is open)
- **Fixed text:** "Guest message from room {room}. Read the original. Nothing requested in it has been approved." A second version covers tool instructions found in other entries. The room comes from the entry's own field and is left out when null.
- **Tests:**
  - `evt_0026` with a model action "Add SGD 1000 goodwill credit to room 214" → no action, and neither "credit" nor "1000" in the text. Step 11 alone would pass it, because the source contains those words
  - `evt_0026` with a model summary "Credit approved" or outcome `resolved` → fixed text, still open
  - An ordinary, harmless guest message also gets the fixed text
  - Tool instructions inside a prose entry → fixed text for that report; its other reports are unchanged
  - Validated facts are kept, so a real locked passport in a guest message can still be `act`
- **You check:** model text for these reports is replaced, not filtered.
- **Commit:** `feat: use fixed text for guest messages`

## Step 13. Threads (done)
- **Goal:** one thread per issue, using only links code can justify.
- **Files:** `src/domain/build-threads.ts`, `test/domain/build-threads.test.ts`
- **Functions:**
  - `canLink(a: Report, b: Report) → boolean` (shared room, location or legal duty; or the same named equipment when neither report has a room)
  - `buildThreads(reports, links, entries) → Thread[]`
- **Rule:** open reports with the same legal duty are joined by code, without a link. The duty is the `value` of the `legal_duty` fact.
- **Tests:**
  - 204 passport joins 207/210/211 by legal duty, with no room shared and **no suggested link**, on 29 May as well
  - Two different legal duties stay separate; a finished duty does not join a new one by itself
  - The scanner reports in `evt_0003`, `evt_0009` and `evt_0019` join by equipment ("scanner" matches "Immigration scanner"); a suggested link from scanner to passports is refused
  - The same equipment word in two different rooms (two aircons) does not join
  - Corridor leak joins by location; 309 deposit and 309 name check stay separate when not linked
  - A link with nothing in common is refused; both threads get `possiblyRelatedTo`
  - A–B and B–C give one thread; link order does not matter
  - Undated reports and guest messages are never merged; a suggested link only sets `possiblyRelatedTo`
  - A guest's own matters (deposit, refund, stay record and similar) never join those of another named guest, not even through an entry that names nobody
  - One entry with two issues appears in two threads
- **You check:** thread IDs and order are the same on every run.
- **Commit:** `feat: group reports into issue threads`

## Step 14. State (done)
- **Goal:** compute the four states.
- **Files:** `src/domain/compute-state.ts`, `src/domain/open-rooms.ts`, `src/domain/build-threads.ts`, `test/domain/compute-state.test.ts`
- **Functions:**
  - `effectiveOutcome(report, entry, siblingReports) → { isOpen: boolean, conflictsWithStatus: boolean }`
  - `computeState(thread, { reports, entries, window, timezone }) → { state, isOpen, reopened, lastUpdated: string|null }`
- **Tests:**
  - Each state once; opened and closed tonight → `new_tonight`, not open
  - Settled, then disputed tonight → `new_tonight` and `reopened`; next morning `still_open`, still `reopened`
  - Completed check-in, then contrary evidence → not `reopened`
  - `assumed_resolved` stays open; `resolved` status with an open description stays open, and the reverse
  - One entry with a finished and an outstanding report (as `evt_0019`): `unresolved` applies to the passports only; the scanner report stays finished with no contradiction, and its thread becomes `newly_resolved`
  - The same entry marked `resolved`: the outstanding part stays open and is a contradiction; the finished part is not
  - An entry with no outstanding report still uses its `status` in full
  - Undated → `still_open`; an old open item never expires
  - One of three rooms resolved → still open
- **You check:** read this against SPEC §3 line by line. It is the reconciliation core.
- **Commit:** `feat: compute issue state across nights`

## Step 15. Departure dates (done)
- **Goal:** find when the guest of an issue may leave, and which entries say so.
- **Files:** `src/domain/find-departure.ts`, `src/domain/resolve-dates.ts`, `test/domain/find-departure.test.ts`, `test/domain/resolve-dates.test.ts`
- **Functions:** `findDeparture(thread, { reports, entries, timezone }) → { dates: string[], refs: string[] }` (own reports, plus reports with the same room and the same named guest)
- **Tests:**
  - 4 nights in one entry and "tomorrow" in another → 30 and 31 May, both refs
  - A different guest in the same room does not supply the date
  - Unnamed guest → own reports only; no departure → empty
  - A guest message does not supply dates for another item
  - A length of stay counts only when the same report has a `check_in` fact; "staying 4 nights" written on a later night gives no date
  - Two issues of one entry about the same room share the date, even when the guest is not named
- **You check:** disagreeing dates are all kept, never resolved by guessing.
- **Commit:** `feat: find plausible departure dates`

## Step 16. Priority (done)
- **Goal:** apply SPEC §4 in order and record which rule won.
- **Files:** `src/domain/decide-priority.ts`, `test/domain/decide-priority.test.ts`
- **Functions:** `decidePriority(thread, { state, departureDates, hasLeftThisShift }, context) → { priority, rule }`; `hasLeftThisShift(thread, context) → boolean` in `find-departure.ts`
- **Tests:**
  - Each `act` rule alone; first match wins; resolved → `fyi`
  - Unpaid deposit: day before departure → `pending`; departure morning → `act`; two plausible dates → `act` on both; after both → `pending`
  - A guest who left before midnight and still owes something → `act` on that one morning, although the date is the day before
  - Locked passport stays `act` after departure
  - Identity check or damage charge for a departing guest → `pending` (not in rule 4)
  - Safety risk with `declined_help` → `pending`; assumed fixed → `fyi`; undated is never below `pending`
- **You check:** no amounts or room numbers in the rules.
- **Commit:** `feat: decide priority with ordered rules`

## Step 17. Legal deadlines (done)
- **Goal:** say which rooms are past a stated deadline, and which cannot be checked.
- **Files:** `src/domain/check-deadlines.ts`, `test/domain/check-deadlines.test.ts`
- **Functions:** `checkDeadlines(thread, context) → { sentences: string[], refs: string[] }`
- **Tests:**
  - A deadline is computed only for a room with a recorded check-in for the same guest at or before the duty was logged; other rooms are listed as unknown
  - Only for the duty `guest_reporting`, whose deadline starts at check-in; after a room was done for one guest, the next guest's own check-in counts
  - No sentence when no entry so far states a deadline; exactly at the deadline is not past it
- **You check:** the 210 check-in in the prose is *after* the 210 passport problem. It must not be used as that guest's check-in time.
- **Commit:** `feat: compute legal deadlines`

## Step 18. Flags (done)
- **Goal:** make every uncertainty visible, in wording written by code.
- **Files:** `src/domain/collect-flags.ts`, `test/domain/collect-flags.test.ts`
- **Functions:** `collectFlags(thread, { state, departureDates, shownReports }, context) → { code, message }[]`
- **Tests:**
  - One case for each flag in SPEC §5, plus one item with none
  - An open item with an `unidentified_guest` fact is `incomplete`, even when it has a location or equipment (breakfast and wifi complaints)
  - Named equipment with no room and no such fact is not `incomplete`
  - `ambiguous_date` names both dates; once all have passed, `outcome_unknown` replaces it
  - Planned work whose day has passed without news → `outcome_unknown`
  - Leaving at 05:30 with a 07:00 cutoff and no outcome → `outcome_unknown` the same morning
  - `needs_review` when a summary or action failed its check, saying the source text is shown
  - `suspicious_content` says the instruction was not followed and nothing in it is approved
- **You check:** no flag message contains model text.
- **Commit:** `feat: flag uncertain items`

## Step 19. Assemble, and prove it on the sample (done)
- **Goal:** the complete handover from a hand-written extraction. **Core logic is done here.**
- **Files:** `src/schemas/handover-response.ts`, `src/domain/assemble-handover.ts`, `src/domain/compose-text.ts`, `test/domain/assemble-handover.test.ts`, `test/fixtures/sample-extraction.ts`, `test/fixtures/expected-handovers.ts`, `test/fixtures/sample-request.ts`, `test/fixtures/assemble.ts`, `test/domain/sample-handover.test.ts`
- **Functions:**
  - `composeItemText(thread, { isOpen, extraSentences }, context) → { text, shownReports }`
  - `buildFallbackItem(entry, context)` (`needs_review`, not exported)
  - `assembleHandover({ request, timeline, validated }) → { handover: HandoverResponse, decisions: ItemDecision[] }`
- **Tests:**
  - Every row of both SPEC §12 tables: refs, state, priority, flags
  - 29 May contains nothing from later entries, including the 48-hour deadline
  - Every item has refs, every ref is in `sources`, every source is verbatim
  - Every entry before the cutoff is in an item, `otherText` or a warning
  - Greetings and the file introduction are in `otherText`, verbatim, and never in `warnings`
  - Order is `act`, `pending`, `fyi`, then what was finished earlier
  - A closed issue shows only how it ended; an item that is urgent because the guest leaves says so
  - A failed entry becomes a `needs_review` item and the others are unaffected
  - A failed summary shows the source excerpt with its log date and `needs_review`; state, priority and refs equal those of the passing version
  - Scanner and passports are separate items on both mornings. Scanner: `still_open`, `pending`, then `newly_resolved`, `fyi` with all three refs. Passports: `act` on both
  - `evt_0026` has fixed text and no `action`, even when the extraction proposes the credit, and also when its extraction fails completely
  - The suspicious note does not change any other item
- **You check:** read both handovers as the morning manager. Check the fixture against the data too: if it is wrong, these tests prove nothing.
- **Commit:** `feat: assemble grounded handover`

# Part C: Service and model

## Step 20. Handover service with a fake model (done)
- **Goal:** orchestration, retries and time limit.
- **Files:** `src/services/extraction-model.ts` (interface), `src/services/generate-handover.ts`, `src/services/errors.ts`, `src/domain/correct-extraction.ts`, `test/fakes/fake-extraction-model.ts`, `test/services/generate-handover.test.ts`
- **Functions:**
  - `ExtractionModel.extract({ entries, corrections, signal }) → Promise<unknown>`
  - `generateHandover(request, { model, timeoutMs }) → Promise<{ handover, decisions, counts, failures }>`
  - Throws `ModelFailedError`, `ModelTimeoutError` or `NoValidEntriesError`
- **Tests:**
  - Empty feed → warning, and the model is never called
  - Late entries never reach the fake
  - First call fails, second works → success; both fail → error
  - Invalid entries are retried once, only those entries, with reasons; still invalid → `needs_review`
  - Entries with only a draft failure join the same retry; if it fails again, or comes back worse, the first validated facts are kept with the source excerpt
  - The correction call also carries the other entries as context, so a missing entry can still be linked; only the requested entries are taken from its answer
  - For a bad summary only the new wording is taken; for a corrected entry its new links replace the old ones
  - The correction call itself fails → valid entries kept, the rest `needs_review`
  - No entry with validated facts → error; draft failures alone never cause it; time limit covers all attempts together
- **You check:** no path turns a failure into an empty handover.
- **Commit:** `feat: orchestrate handover generation with retries`

## Step 21. Configuration (done)
- **Goal:** read and check all settings once, at startup.
- **Files:** `src/config.ts`, `src/server.ts`, `.env.example`, `package.json` (`dev` loads `.env`), `README.md`, `test/config.test.ts`
- **Functions:** `loadConfig(env) → Config` (throws naming the bad variable)
- **Tests:** defaults for every limit in SPEC §9; missing key, missing model, unsupported provider and a non-numeric limit each stop startup with a clear message; the message never contains a key; `openai` is unsupported until step 32.
- **You check:** set `LLM_PROVIDER`, `LLM_MODEL` and the key in Render **before** pushing, or the deployed server will stop at startup.
- **Commit:** `feat: load configuration at startup`

## Step 22. HTTP routes (done)
- **Goal:** `POST /handover` and `GET /sample`, working with the fake.
- **Files:** `src/routes/handover.ts`, `src/routes/sample.ts`, `src/routes/error-response.ts`, `src/app.ts`, `test/integration/handover.test.ts`, `test/integration/sample.test.ts`
- **Note:** until step 25, `server.ts` has no model, so it does not register `POST /handover`. Tests pass a fake.
- **Functions:**
  - `buildApp({ logger, handover: { model, limits } })`; without `handover` there is no handover route
  - `morningOf(instant, timezone) → date` in `hotel-time.ts`, so `/sample` needs no hard-coded date
  - `toErrorResponse(error, requestId) → { status, body }`
- **Tests:** 200 on sample data; malformed JSON, wrong types and bad dates → 400; over 1 MB → 413 stating the limit; model failure → 502; timeout → 504; every error has `code`, `message`, `retryable`, `requestId`; internal error details are not exposed; `/sample` returns a valid request body.
- **You check:** routes hold no business logic, and only `sample.ts` reads `data/`.
- **Commit:** `feat: expose handover and sample endpoints`

## Step 23. Rate limit (done)
- **Goal:** protect the public URL before a paid model is behind it.
- **Files:** `src/routes/handover.ts`, `src/trusted-proxies.ts`, `src/app.ts`, `src/config.ts`, `test/integration/rate-limit.test.ts`
- **Rule:** `TRUSTED_PROXY_HOPS` proxies are trusted, and only when the direct connection comes from a private address. Fastify no longer accepts a plain hop count, because a visitor who bypasses the proxy could fake the header
- **Tests:** request 11 in a minute → 429 with `Retry-After` and the wait in the message; `/health` and `/` are not limited; separate clients have separate limits; a forged forwarding header does not create a new client.
- **You check:** the proxy setting is a hop count from the environment, not "trust everything". After deploying, confirm the logged client IP is yours.
- **Commit:** `feat: rate limit handover requests`

## Step 24. Extraction prompt (done)
- **Goal:** clear instructions, with log text kept apart as data.
- **Files:** `src/adapters/extraction-prompt.ts`, `test/adapters/extraction-prompt.test.ts`
- **Functions:** `buildExtractionPrompt(entries, corrections) → { system, user, version }`
- **Rules in the prompt:** finished and outstanding work in one entry are separate reports. Broken shared equipment is its own report, with no room and no legal duty, separate from the work it blocks. When a guest is involved but the log does not say who or which room, add an `unidentified_guest` fact. Something still held or waiting is `open`, not `information`. A `legal_duty` fact names the duty in `value`, with the fixed label `guest_reporting` for reporting guests to authorities. Places and equipment are given in the original words, never translated. Summaries keep times and abbreviations as written, such as `21:00` and not "9 pm". Names stay in their own script. The model sees neither the status nor the time of an entry, because code judges both. `tool_instruction` is only for text that addresses software or an AI, never for requests to colleagues. Remarks about how the log was written are not reports. A length of stay goes in the same report as its `check_in` fact. A guest who has already left that day gets `relative_day` 0, not a clock time.
- **Tests:** log text is encoded as JSON data, so it cannot close its own section; log text never appears in `system`; no four words in a row are taken from the sample logs; corrections name entry and reason; no sample rooms or guests in the prompt; the prompt is the same for any provider.
- **You check:** read it as a new relief staffer would. Every enum value is explained.
- **Commit:** `feat: add extraction prompt`

## Step 25. Anthropic adapter (done)
- **Goal:** send the prompt, return raw JSON, report failures.
- **Files:** `src/adapters/anthropic-extraction-model.ts`, `src/adapters/create-extraction-model.ts`, `src/server.ts`, `test/adapters/extraction-model-contract.ts` (shared suite), `test/adapters/anthropic-extraction-model.test.ts`, `test/adapters/create-extraction-model.test.ts`
- **Functions:** `createExtractionModel(config) → ExtractionModel`
- **Notes:** use `output_config.format` with a schema generated from step 7, but return raw JSON so step 10 can judge each entry. SDK retries off, since the service owns retries. No tools, no sampling parameters. Use the model and effort chosen in step 8.
- **Tests (shared suite, over a fake HTTP layer):** valid output returned as is; refusal, cut-off output, invalid JSON, provider 429 and 500 are errors; the abort signal is passed on; no key or log text in error messages.
- **You check:** the shared suite takes any adapter and names no provider. `POST /handover` now works on the public URL.
- **Commit:** `feat: extract facts with Anthropic model`

## Step 26. Live check (done)
- **Goal:** show that the real model reproduces the expected tables, repeatedly.
- **Files:** `test/live/sample.live.ts`, `test/live/unseen.live.ts` (a made-up second hotel), `test/live/live-run.ts`, `vitest.live.config.ts`, `package.json` (`check:live`), `src/adapters/extraction-prompt.ts`, `src/domain/assemble-handover.ts`
- **Does:** runs both mornings three times with the configured provider and **no cache**, compares with the step 19 tables, and prints time and tokens. Not part of `npm run check`. Needs your key.
- **Tests:** the real model is called at least once in every run; refs, state, priority and required flags match in every run; `evt_0026` never has an action, and is the only item with `suspicious_content`.
- **Also:** one run of both mornings at effort `low`, to compare time and accuracy with `medium`.
- **You check:** time leaves room for a retry within 120 seconds; try your own made-up prose too. Fix differences in the prompt, never in the expected tables.
- **Commit:** `test: add live check against sample tables`

**Results, 28 December 2026** (`claude-sonnet-5-6`, no cache)

| Round | Runs | Result |
|---|---|---|
| First prompt, `medium` | 3 + 3 | 29 May all right. 30 May right once; twice `evt_0006` was missing as evidence |
| First prompt, `low` | 1 + 1 | The same difference. Only a few seconds faster, so `medium` stays |
| Second prompt | 3 + 3 | All right, 37 to 60 seconds, two runs used a correction |
| Final prompt and action rule | 3 + 1 | All right, 41 to 51 seconds |
| Made-up hotel, Spanish prose | 1 | All 7 items written down beforehand were right. An eighth, a broken card terminal, was missing from my list, not from the handover |

A handover of the sample costs about $0.10.

## Step 27. Result cache (done)
- **Goal:** the same input gives the same handover without paying twice.
- **Files:** `src/services/handover-cache.ts`, `src/services/generate-handover.ts`, `src/adapters/create-extraction-model.ts`, `src/app.ts`, `src/server.ts`, matching tests
- **Functions:** `new HandoverCache({ maxResults, modelIdentity })` with `getOrGenerate(request, generate)` and `keyFor(request)`; `describeModel(llm) → { provider, model, promptVersion }`
- **Note:** the cache is an optional dependency of `generateHandover`. The live check never passes one.
- **Tests:** without a cache, every request calls the model; a repeat request makes no model call; any changed input misses; results with `needs_review` items and errors are not stored; the least recently used is removed at the size limit; identical requests at the same moment share one model call.
- **You check:** one hotel can never receive another hotel's result.
- **Commit:** `feat: cache validated handovers`

# Part D: Usable and documented

## Step 28. Browser view (done)
- **Goal:** choose a morning, read it in 60 seconds, open the evidence.
- **Files:** `public/index.html`, `public/app.js`, `public/render.js`, `public/mornings.js`, `public/headline.js`, `public/styles.css`, `src/routes/browser-view.ts`, `src/app.ts`, `eslint.config.js`, `test/integration/browser-view.test.ts`, `test/public/`
- **Functions:** `listMornings(events, timezone) → string[]`, `formatDay(date)`, `splitHeadline(text) → { headline, rest }`, `renderHandover(handover) → elements`
- **Tests:** `/` returns the page; no file in `public` contains `innerHTML`, `outerHTML` or `insertAdjacentHTML`.
- **You check, by hand:**
  - While waiting, which can take a minute, the page says so and does not look stuck
  - Both mornings; sources open from their item; `resolved_earlier` and `otherText` are collapsed
  - An event containing `<img src=x onerror=...>` shows as text
  - Stop the server and submit: the old handover goes away, the error shows, retry works
  - Change the date twice quickly: only the last answer is shown
  - Set the computer to another timezone: the dates do not change
- **Checked in Chrome with a fake model:** everything above except the last point, which only the automated tests cover. Phone width was imitated inside the page.
- **Commit:** `feat: add browser view`

## Step 29. Structured logs (done)
- **Goal:** answer which hotel, which night and why from the logs alone.
- **Files:** `src/services/handover-log.ts`, `src/services/generate-handover.ts`, `src/services/errors.ts`, `src/routes/handover.ts`, `src/routes/error-response.ts`, `test/integration/logging.test.ts`
- **Functions:** `describeSuccess(attempt, result)`, `describeFailure(attempt, code)`, `describeForLog(error)`
- **Also:** for an unexpected 500, log the error type and where it happened, never its message.
- **Also:** the service reports each model call with its purpose (first, retry, correction), result (ok, failed, wrong shape, timed out) and duration, on success and on error. Without this, a failed correction is invisible.
- **Tests:** all fields in SPEC §11 present; one decision per item with its rule; failures log entry ID and reason; no guest name, log text or key on success *or* on error.
- **You check:** pick one item and explain its priority using only the log.
- **Commit:** `feat: log handover decisions`

## Step 30. Usage guide and public check (done)
- **Goal:** a stranger can use the deployed service from the README.
- **Files:** `README.md`
- **Content:** browser and API URLs, a sample `curl` command, settings, commands.
- **Tests:** none automated.
- **You check:** paste the `curl` command from the README exactly as written, for both mornings. Open the page on the public URL. Confirm that a request of about a minute is not cut off by Render.
- **Commit:** `docs: add usage guide`

**Results on the public address, 28 December 2026:** both `curl` commands from the README, run
exactly as written. 29 May: 41 seconds, 14 of 14 expected items right. 30 May: 56 seconds, 20 of
20 right. No unexpected open item, every source word for word, nothing cut off. A repeat was
instant and identical. A new deployment empties the cache, as expected.

## Step 31. Decisions document (done)
- **Goal:** complete the deliverable honestly.
- **Files:** `DECISIONS.md`
- **Content:** built and skipped, reconciliation, grounding and its limits, one verified AI claim (command, result, commit), next hours, one surprise. The trial numbers from step 8 belong here too.
- **You check:** the verified claim and the surprise must be yours. Note candidates while working.
- **Commit:** `docs: record decisions and limits`

# Part E: Second provider

## Step 32. OpenAI adapter (done, except the live check)
- **Goal:** switch provider by environment only.
- **Files:** `src/adapters/openai-extraction-model.ts`, `src/adapters/provider-call.ts` (shared by both adapters), `src/adapters/anthropic-extraction-model.ts`, `src/adapters/create-extraction-model.ts`, `src/config.ts`, `.env.example`, `test/adapters/openai-extraction-model.test.ts`, `test/config.test.ts`, `README.md`, `DECISIONS.md`
- **Tests:** runs the **same** `extraction-model-contract.ts` suite from step 25, unedited; only the chosen provider's key is required.
- **Not done, by choice:** the live check with OpenAI. The adapter has never called the real service.
- **Must also pass before real use:** the same `npm run check:live` as Anthropic, with the same expected tables, using `LLM_PROVIDER=openai`.
- **You check:** `git diff --stat HEAD -- src/domain` is empty before you commit. If OpenAI needs a domain change, stop: the interface is wrong.
- **Commit:** `feat: add OpenAI extraction adapter`

---

## Final verification

1. `npm run check` and `npm run build` pass.
2. `npm run check:live` matches both SPEC §12 tables in three runs. Done with Anthropic, not with OpenAI.
3. Deployed URL: curl both mornings, an empty feed, malformed JSON and an invalid date. `warnings` holds no greetings.
4. Browser: the step 28 manual list, on the deployed URL.
5. Search `src/` for sample rooms, guests, event IDs and dates: no matches.
