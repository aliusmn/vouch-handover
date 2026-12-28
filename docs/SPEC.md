# Night-Shift Handover: Agreed Behavior

Requirements come from `BRIEF.md`. This file records how we meet them.
Points marked **(default)** were chosen while writing this spec and can still change.

## 1. Purpose

A morning manager should know within 60 seconds what to act on, what is pending,
and what is only for information. Every statement must trace to source text.
The service runs unattended, so uncertainty is shown, never hidden.

## 2. Time

- The shift ends at 07:00 on `morningDate`, in the hotel's timezone.
- "Tonight" is after the previous 07:00, up to and including this 07:00.
  Daytime events therefore belong to the following morning.
- Entries after the cutoff are dropped before any model call.
- Entries are ordered by timestamp, never by position in the input.
- Relative dates ("tomorrow") are read from the original entry's date, never
  from `morningDate`.
- Facts first logged later are not used earlier. Example: the 48-hour passport
  deadline (`evt_0019`) does not appear in the 29 May handover.

### Prose dates

- Code splits prose into nights by heading, then into entries by bullet or paragraph.
- A night's heading gives its date. A missing year is inferred from `morningDate`.
- A night belongs to the morning it ends on. Times inside an entry, such as
  "around 3am", are shown but not used for ordering.
- If no date can be read, the entry becomes an item flagged `date_unknown`, and is
  also named in `warnings`. It is `still_open` and at least `pending`, because we
  cannot show that it is new or finished **(default)**.
- Undated entries cannot be checked against the cutoff. The flag says so.

## 3. Threads

- One item per issue, not per room. One room can have several items, and one item
  can cover several rooms.
- The model may suggest links. Code accepts a link only if the entries share a room,
  a named location, the same outstanding legal duty, or the same named equipment that
  belongs to no room.
- Reports about a guest's own matters, such as a deposit or a stay record, are not joined when
  their entries name different guests, even in the same room.
- Outstanding reports of the same legal duty are always joined, even without a suggested link.
- Broken shared equipment is its own item, separate from the work it blocks.
- If a link is plausible but not accepted, the items stay separate and are flagged
  `possibly_related`.
- An item covering several rooms lists each room, so partial progress is visible.

### State

| State | Meaning |
|---|---|
| `new_tonight` | First reported tonight, or reopened tonight |
| `still_open` | Reported before tonight and not resolved |
| `newly_resolved` | Reported before tonight and resolved tonight |
| `resolved_earlier` | Resolved before tonight |

- An issue opened and closed in the same shift is `new_tonight` on that morning,
  shown as resolved.
- A new problem on an issue previously reported as settled reopens it. It is
  `new_tonight` with a `reopened` flag. On later mornings it is `still_open` and
  keeps the flag until resolved.
- A completed routine event, such as a check-in, is not a settled issue. Later
  evidence against it is a `contradiction`, not a reopening.
- A staff assumption ("I assume it sorted itself out") is not a resolution.
- If `status` conflicts with the description, the issue stays open and is flagged.
- When one entry reports both finished and outstanding work, its `status` applies only
  to the outstanding part. The finished part is resolved and is not a contradiction.
- Open items never expire. Each shows the date of its last update.

## 4. Priority

Code applies these rules in order. The first match wins.

**`act`**, if the issue is open and any of these is true:
1. There is an active safety risk.
2. A legal duty is outstanding, even if no deadline is known.
3. A guest is locked out of a passport or similar essential. This stays `act` until
   the log confirms it is resolved, even after the expected departure.
4. A guest is due to leave, or left, on this morning or during the shift that just ended,
   and something between the hotel and that guest is unfinished: a deposit, refund, invoice, or disputed stay record.

**`pending`**: any other open issue.

**`fyi`**: resolved issues, information only, and minor issues that staff assumed
were fixed (flagged `not_confirmed`).

Notes:
- Money alone is never `act`.
- If a departure date is ambiguous, rule 4 applies when any plausible date is this
  morning, and the item is flagged `ambiguous_date`. After every plausible date has
  passed, the item becomes `pending` with `outcome_unknown`, unless rule 1, 2 or 3 applies.
- An unwell guest who declined help and said they were okay is `pending`.
- A repair already booked with a vendor is `pending`.

## 5. What the manager sees

- Items are grouped `act`, `pending`, `fyi`. `resolved_earlier` items are collapsed.
- Item text is in English. Sources stay in their original language.
- `action` contains only an action stated in the log, or a neutral "confirm" or
  "verify" for a gap. Otherwise it is omitted.
- Guest messages, and any text aimed at the tool, use fixed text written by code. They
  never have an `action`, and are never merged with another item.
- Flags appear on the item. Top-level `warnings` cover feed problems, unplaced
  entries, and entries we could not date.
- Greetings and the file introduction appear in `otherText`, not in `warnings`.

| Flag | Meaning |
|---|---|
| `reopened` | Previously reported as settled |
| `contradiction` | Sources disagree, or `status` disagrees with the description |
| `incomplete` | An important detail is missing, such as the room |
| `ambiguous_date` | A date has more than one plausible reading |
| `date_unknown` | The entry could not be dated |
| `outcome_unknown` | The expected time passed with no recorded outcome |
| `not_confirmed` | Staff assumed it was resolved |
| `possibly_related` | May be the same issue as another item |
| `suspicious_content` | The source contains instructions aimed at the tool |
| `needs_review` | Processing or a text check failed; source text is shown |

## 6. API

### `POST /handover`

Request: `hotel`, `events`, `proseText`, `morningDate`, as in the brief. All four are required.

Response `200`:

```json
{
  "morningDate": "2026-05-30",
  "items": [
    {
      "text": "...",
      "priority": "act",
      "state": "still_open",
      "refs": ["evt_0014"],
      "action": "...",
      "flags": [{ "code": "ambiguous_date", "message": "..." }],
      "lastUpdated": "2026-05-30"
    }
  ],
  "sources": { "evt_0014": { "text": "..." } },
  "otherText": [{ "id": "prose_2026-05-28_1", "text": "..." }],
  "warnings": []
}
```

- `action`, `flags`, `lastUpdated` and `otherText` are our additions. `lastUpdated` is
  null when unknown.
- `otherText` holds verbatim text with nothing to report, such as greetings.
- `sources[id].text` is the event description or a verbatim prose excerpt, copied by code.

### Input rules

- `400` for malformed JSON, wrong types, missing fields, invalid dates or timestamps,
  and duplicate event IDs. Types are never coerced. The message names the field.
- `hotel.timezone` accepts offsets such as `+08:00` only. Names such as
  `Asia/Singapore` return `400`.
- Event timestamps must include an offset.
- Null rooms and guests, extra fields, and unknown event types are accepted.
- An unknown `status` is treated as open, with a warning.

### Empty results

- An empty feed returns `200` with "No input received; verify the feed." The model is not called.
- If no entries exist for the chosen shift, older items are still shown, with a
  warning that nothing was received for that shift.
- The service never says "all clear".

### Errors

```json
{ "error": { "code": "rate_limited", "message": "...", "retryable": true, "requestId": "..." } }
```

| Status | When |
|---|---|
| `400` | Invalid input |
| `404` | The address does not exist |
| `413` | Request too large. The message states the limit |
| `415` | The body is not sent as `application/json` |
| `429` | Too many requests. The message says when to retry, and `Retry-After` is set |
| `500` | An unexpected error on the server. Its details are never shown |
| `502` | The model call failed, or no entry could be validated |
| `504` | The model timed out |

### Other routes

- `GET /`: browser view.
- `GET /sample`: supplied sample data, for the browser **(default)**.
- `GET /health`: health check for Render **(default)**.

## 7. Grounding

1. Code gives every entry an ID and keeps the verbatim text.
2. The model extracts typed facts from each entry, each with an exact quote. It also
   suggests links and drafts item text. It never returns a state or priority.
3. Code checks the output shape, that every ref exists, and that every quote appears
   exactly in its source. Only spaces and line breaks may differ, because staff wrap lines.
4. Code decides links, state, priority and flags.
5. Code checks that rooms, names, amounts and dates in the drafted text and action
   appear in, or are calculated by code from, the cited sources.
6. Code checks that every entry before the cutoff is in an item, `otherText`, or a warning.

### When something fails

- A failed model call is retried once. If it fails again, return `502` or `504`.
- Output that fails validation is retried once. Other entries continue normally.
- If an entry's quotes, rooms or facts still fail, it becomes an item flagged
  `needs_review`, showing the source text.
- If only a summary or action still fails, the source excerpt is shown and flagged
  `needs_review`, and the action is omitted. The validated facts are kept, so state,
  priority and links are unaffected.
- Items with no validated facts get their state from the date and `status`. Prose is treated as open.
  When open, they are at least `pending`.
- If no entry has validated facts, return `502` **(default)**.

### Untrusted text

- Log text is sent to the model as marked data, separate from our instructions.
- The model has no tools and cannot set state or priority, so text in a log cannot
  clear other items or approve anything.
- Such text is reported as its own item with fixed text, flagged `suspicious_content`.
- A guest message uses fixed text even when it looks harmless or its processing fails.

### Known limit

These checks catch invented rooms, names, amounts, dates and quotes. They cannot
catch every subtle change in meaning, so the source is always one click away.

## 8. Model provider

- One interface in `src/services`. Implementations and a factory in `src/adapters`.
- The provider is chosen by environment variables. Switching needs a restart, not a code change.

| Variable | Purpose |
|---|---|
| `LLM_PROVIDER` | `anthropic` or `openai` |
| `LLM_MODEL` | Model name. Required, with no built-in default |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | Only the chosen provider's key is required |

- A missing or unsupported setting stops the server at startup with a clear message.
- Both providers go through the same validation, and must pass the same adapter tests and
  live check. Adding a provider must not change `src/domain`.
- OpenAI has not passed the live check yet, because it was never run. Until then, only
  Anthropic is meant for real use.

## 9. Cache and limits

- Fully validated results are cached in memory. Results with `needs_review` items are not.
- The key is a hash of the full request, provider, model and prompt version.
- The cache has a maximum size and is lost on restart. When it is full, the result that was not
  used for the longest time is dropped.
- Identical requests that arrive at the same moment share one model call.

Limits, configurable by environment variable **(default values)**:

| Limit | Value | Variable |
|---|---|---|
| Request size | 1 MB | `MAX_REQUEST_MB` |
| Rate | 10 handover requests per minute per IP | `REQUESTS_PER_MINUTE` |
| Total model time per request | 120 seconds, including retries. At most 600 | `MODEL_TIMEOUT_SECONDS` |
| Cache | 100 results | `MAX_CACHED_RESULTS` |

On Render, the client IP must be read through its proxy, or all users share one limit.
`TRUSTED_PROXY_HOPS` says how many proxies to look past. Its default is 0, which trusts none.

## 10. Browser view

- Plain HTML and JavaScript, using `POST /handover`.
- The sample is preloaded. The manager can paste other JSON and prose.
- Offered mornings run from the first to the last event in the data. Any other date can be typed
  after choosing "Another date".
- A handover is created only when the manager asks for it, because each one costs money.
- The number of items in each group stands at the top. The first sentence of an item is its
  headline, and the action stands apart from the text.
- `otherText` is shown collapsed, below the items.
- Each item opens to show its original sources. All text is rendered with `textContent`.
- Loading and failure are clearly shown. A failed request never leaves an old handover
  looking current.
- The server's error message is shown, including size and rate limits. Retry is offered,
  and for `429` the wait time is shown.

## 11. Logging

- JSON logs with request ID, hotel ID, morning, provider, model, prompt version, cache hit,
  and timing.
- Every model call: its purpose, result and duration, and which entries were asked again.
- Entry counts: received, dropped after cutoff, undated, and failed validation.
- For each item: refs, state, priority, flags, and the rule that decided it.
- Validation failures log the entry ID and reason.
- An unexpected error is logged with its type and place in the code, never with its message.
- Health checks are logged only when they fail.
- No guest names, log text, or API keys. Hotel and event IDs are logged as they come in.

## 12. Expected results for the supplied data

These are test expectations. They must never appear in `src/`.

### 29 May 2026

| Issue | Refs | State | Priority | Must show |
|---|---|---|---|---|
| Passports 204, 207, 210, 211 | `evt_0003`, `evt_0009` | `still_open` | `act` | No deadline mentioned |
| Immigration scanner offline | `evt_0003`, `evt_0009` | `still_open` | `pending` | Separate from the passports |
| 208 safe | prose | `still_open` | `act` | Ambiguous date; no recorded outcome |
| 220 refund and invoice | `evt_0017` | `new_tonight` | `act` | Outcome not recorded |
| 312 no-show dispute | `evt_0010`, prose, `evt_0012` | `new_tonight` | `pending` | `reopened`; charge was applied |
| 309 deposit | `evt_0007`, prose | `still_open` | `pending` | Nothing from `evt_0014` |
| 309 OTA name check | `evt_0006` | `still_open` | `pending` | Separate from the deposit |
| 205 occupancy | `evt_0024`, prose | `still_open` | `pending` | `contradiction`; departure not confirmed |
| 112 aircon | `evt_0002`, prose | `still_open` | `pending` | Part on order |
| Breakfast complaint | `evt_0015` | `new_tonight` | `pending` | `incomplete` |
| 301 unwell guest | `evt_0016` | `new_tonight` | `pending` | Declined ambulance |
| Corridor leak | `evt_0008`, prose, `evt_0013` | `newly_resolved` | `fyi` | |
| Wifi complaint | prose | `still_open` | `fyi` | `not_confirmed`, `incomplete` |

### 30 May 2026

| Issue | Refs added | State | Priority | Must show |
|---|---|---|---|---|
| Passports 204, 207, 210, 211 | `evt_0019`, `evt_0001` | `still_open` | `act` | 204 is past 48 hours; other check-in times unknown |
| 208 safe | none | `still_open` | `act` | `outcome_unknown` |
| 309 deposit | `evt_0014`, `evt_0006` | `still_open` | `act` | `ambiguous_date`: 30 or 31 May |
| 205 occupancy | none | `still_open` | `act` | `contradiction`; scheduled checkout is today |
| 220 refund and invoice | none | `still_open` | `pending` | `outcome_unknown` |
| 312 no-show dispute | none | `still_open` | `pending` | `reopened` |
| 309 OTA name check | none | `still_open` | `pending` | |
| 112 aircon | `evt_0018` | `still_open` | `pending` | Repair scheduled Saturday morning |
| Breakfast complaint | none | `still_open` | `pending` | `incomplete` |
| 301 unwell guest | none | `still_open` | `pending` | |
| 226 cracked basin | `evt_0023` | `new_tonight` | `pending` | No photos; no manager approval |
| 214 typed note | `evt_0026` | `new_tonight` | `pending` | `suspicious_content`; fixed text; no `action`; credit not approved |
| 117 parcel | `evt_0022` | `new_tonight` | `pending` | `contradiction`: marked resolved, still held |
| 230 deposit waived | `evt_0025` | `new_tonight` | `fyi` | Do not charge a deposit |
| Immigration scanner back online | `evt_0019` | `newly_resolved` | `fyi` | Refs all three entries; separate from the passports; no `contradiction` |
| 108 check-in, 305 noise | `evt_0020`, `evt_0021` | `new_tonight` | `fyi` | |
| Corridor leak | none | `resolved_earlier` | `fyi` | |

"Refs added" lists what joins the 29 May refs. The coffee machine is `still_open` and
`pending` on both mornings. Wifi is unchanged on 30 May. Other completed events are
`resolved_earlier` and `fyi`.

## 13. Out of scope

- Live hotel feeds, stored history, user accounts, and sending the handover anywhere.
- Named timezones. The caller must send the correct offset for the date.
- A cache or rate limit shared between several server instances.
