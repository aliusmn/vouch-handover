# Decisions

Work in progress, updated as steps in `docs/PLAN.md` are finished. Steps 1-30 are done.

## Built and skipped

Built so far:
- Health check, deployed on Render before any feature, to find deployment problems early.
- Strict request validation. Nothing is coerced, and the message names the field.
- One place for hotel time. It never uses the server's timezone.
- A parser that splits prose logs into exact, dated excerpts.
- One timeline of events and prose, with everything after the cutoff removed.
- The complete handover from a hand-written extraction. It matches the expected tables in
  `docs/SPEC.md` for 29 and 30 May. The real model gave the same result in
  the last 10 of 10 live runs (6 for 29 May, 4 for 30 May), in 37 to 60 seconds, for about
  $0.10 each. The prompt was improved on this data: once before
  those runs, and one small rule was added during them.
- `POST /handover` and `GET /sample`. Every error has the same format, and never shows
  internal details.
- A browser view in plain HTML and JavaScript. Log text is only ever added as text, and the
  page may run no script except our own files.
- One log line per handover that explains it: which hotel, which night, why each item has its
  state and priority, and what every model call did.
- Deployed on Render. Both sample mornings, requested there with the commands from the README,
  gave every expected item, in 41 and 56 seconds.

Deliberately skipped:
- **Named timezones** such as `Asia/Singapore`. The caller sends the offset for the date.
- **Reporting every validation problem at once.** Only the first is returned.
- **Automated browser tests.** The browser view will be checked by hand.

## Reconciliation

- A shift runs from after 07:00 to 07:00 the next morning, compared as exact instants.
- Prose has no timestamps, so an entry gets its date from the night heading above it.
- A heading with only a date, such as "10 March", means the night starting that day.
- Prose is placed at the end of its night, after the events of that night.
- A missing year becomes the one closest to the requested morning.
- "Tomorrow", "Saturday" or "4 nights" is worked out by code from the entry it was written
  in, never from the requested morning. Just after midnight it can mean two dates, and
  both are kept.
- The model suggests which reports belong together. Code accepts a link only if they share a
  room, a named place, a legal duty, or shared equipment.
- Open reports of the same legal duty are joined by code. In the trial, the model linked the
  passports only through a later entry, so on 29 May they would have been two items.
- One named guest's deposit or stay record is never joined to another named guest's.
- Code works out the state by replaying each issue's reports in order. An issue with several
  rooms stays open until every room is done.
- When the text and `status` disagree, the issue stays open. A staff guess such as "I assume
  it sorted itself out" does not close anything.
- Checked on 20,000 random issue histories: a night without news never changed an issue,
  apart from "new" becoming "still open" and "resolved tonight" becoming "resolved earlier".
- Priority follows fixed rules in a fixed order, and the rule that decided is recorded. Money
  alone is never urgent. It becomes urgent when the guest leaves, or left during the shift.

## Grounding and limits

- Prose excerpts are cut from the log by position, so they are always verbatim.
- If a heading's date is missing, impossible, contradictory or ambiguous (`03/04`), its
  entries are undated. We do not guess.
- Later entries are dropped before anything else is built. For every morning in the sample,
  sending them or leaving them out gave the same result, apart from the count.
- One trial call on the sample: all 65 quotes were exact, but 1 of 37 entries was missing.
  Code therefore has to check that every entry is accounted for.
- An unknown `status` is treated as open, with a warning.
- The model does not see an entry's status or time. It judges the text alone, and code
  compares it with the status. Log text is sent as JSON data, apart from the instructions.
- The prompt takes no wording from the sample logs, but its rules were improved on them. As a
  check, one made-up log of another hotel, with Spanish prose, two guests in one room and a
  hidden instruction, gave every expected item. One run is a good sign, not proof.
- Every quote, room, place and piece of equipment the model returns must be in that entry's
  text or fields. If one is not, the entry is rejected and the others are kept.
- Numbers, names and non-Latin text in the English summaries must also be in that entry. If
  they are not, the source excerpt is shown instead and the checked facts are kept.
- Guest messages, and any text that tries to instruct the tool, get fixed text and no action.
  The usual text check is not enough: "Add SGD 1000 goodwill credit" passes it, because the
  guest's note contains those words.
- Legal deadlines are calculated by code, only from a logged check-in of the same guest. For
  every other room the handover says that the deadline is unknown.
- Every uncertainty is a flag on the item, in wording written by code. Flags name entries and
  dates, and never repeat log or model text.
- In 420 runs with a damaged model answer (missing entries, invented quotes, wrong outcomes,
  random links), no entry was lost and no invented text was shown. In 420 runs with a
  shuffled answer, the handover was identical.
- A failed model call is repeated once. Entries that fail their checks are asked again once,
  and the rest is kept. If nothing can be validated, the caller gets an error, never an
  empty handover.

Limits on use:
- Logs hold no guest names or log text. Hotel and event IDs are logged as they come in, so a
  name inside an ID would appear there.
- Repeated requests are answered from memory, so they are instant, free and identical. After a
  restart or a new deployment, the model is asked again and the wording may differ.
- The model's answer may have at most 32,000 tokens. The sample needs about 9,600, so a feed
  several times larger is cut off and gives an error instead of a partial handover.
- The rate limit is per visitor (10 handovers a minute), kept in memory, and lost on restart.
  It does not limit the total cost. That needs a spending limit at the model provider.
- `X-Forwarded-For` is believed only for a set number of proxies, and only when the direct
  connection comes from a private address.

Known limits on unseen input:
- The first handover for a feed can take about a minute. The trial call took 53 seconds.
- One malformed event rejects the whole request. This includes an event with no `room`
  field at all (null is fine) and a timestamp without seconds.
- Night headings are read in English only. Numeric and Chinese dates make a night undated.
  A heading in another language, such as "Noche del 27 de mayo", is not recognised, so its
  entries can get the previous night's date.
- A weekday that does not match its date, such as "Sun 10 March" in a year when that is a
  Tuesday, is not flagged. The date is used.
- If a hotel uses date-only headings to mean the morning, its entries land one day late.
- Undated prose and the file introduction cannot be checked against the cutoff.
- An event with a blank description is not shown as an item. It is only named in a warning.
- If one night has both events and prose, the prose counts as later. An issue fixed at 05:00
  that the prose still describes as broken is shown as reopened.
- A quote is proven to be in the source, not to support the conclusion. In the same way, an
  amount such as "100" would be accepted as a room. The source stays one click away.
- The summary check looks at details, not meaning. It cannot tell "was charged" from "was not
  charged", and it misses an invented name at the start of a sentence unless it is a guest.
- It also rejects some correct rewording, such as "9 pm" for 21:00. The source is shown then.
- An instruction to the tool inside a prose log is only recognised if the model reports it.
  It still cannot set a state or a priority.
- A weekday or month from a log in another language cannot be checked in the English summary,
  so it is left out: "el miércoles" became "a visit is scheduled". The source shows the day.
- Numbers written as words, such as "four nights", are not compared with the model's number.
- When a stay is extended, the old departure date is kept as well. The item is urgent on both
  mornings and is flagged as ambiguous.
- A check-in written in prose has no clock time, so no deadline is calculated from it. For
  events, the check-in time is the time it was logged.
- An item shows its latest report, not its history. An older detail, such as the amount of a
  deposit, may only be visible in the sources.
- A length of stay is only used when the same entry says the guest checked in. Written on a
  later night, "staying 4 nights" gives no departure date.
- A `#` title at the top of the file is skipped, even if it contains news.

## AI help and one verified claim
## Next and surprise