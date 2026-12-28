# Decisions

Behaviour is defined in `docs/SPEC.md`, and every step with its results is in `docs/PLAN.md`.

## In short

- **The model reads, code decides.** The model turns log text into facts with exact quotes. Code
  checks every quote, and works out state, priority, dates, deadlines and flags by fixed rules.
- **Uncertainty is shown, never hidden.** When something is missing, contradictory or cannot be
  checked, the item says so and links to the original log entry.
- **On the supplied data** the deployed service gave every expected item for 29 and 30 May
  (14 of 14 and 20 of 20), in 41 and 56 seconds.
- **On other data** there is one live run with a made-up hotel. It gave every expected item, but
  one run is a good sign, not proof.

## What was built, and what was skipped

Built: the JSON endpoint, a browser view with the sources behind each item, strict input checks,
one explaining log line per handover, a cache, a rate limit, and a deployment on Render. The
rules are covered by about 900 automated tests that never call the model. A separate live check
(`npm run check:live`) compares real answers with the expected results.

This took longer than the two hours in the brief. The commit times show the real duration. I
chose to finish the grounding checks and the tests instead of stopping at a first version.

Skipped on purpose:

| Skipped | Why |
|---|---|
| Trying OpenAI for real | An adapter exists and passes the same automated tests as the Anthropic one, but it has never called the real service. Everything measured here is with Anthropic |
| Stored history, user accounts, sending the handover | Outside a first slice. Every request carries the whole history |
| Named timezones such as `Asia/Singapore` | An offset is unambiguous for one date, and the brief uses offsets |
| Night headings in other languages than English | Left out for time. Such a night can get a wrong date, see the limits below |
| Automated browser tests | The view was checked by hand in Chrome. Its date and text logic has tests |
| A cache or rate limit shared by several servers | There is one server |

## Reconciliation across nights

1. **One timeline.** Events and prose are put in order by exact time, in the hotel's timezone.
   Everything after 07:00 on the chosen morning is removed before anything else happens. Prose
   gets its date from the night heading above it.
2. **Threads.** The model suggests which reports are about the same issue. Code accepts this only
   if they share a room, a named place, a legal duty or shared equipment. It never joins the
   deposits or stays of two named guests. Open reports of the same legal duty are joined by code,
   because in a first trial the model missed that.
3. **State.** Code replays each thread in order: new, still open, resolved tonight, resolved
   earlier. A settled issue that comes up again is marked as reopened. An issue with several rooms
   stays open until every room is done.
4. **Doubt keeps an issue open.** If text and `status` disagree, or staff only assume that
   something is fixed, it stays open with a flag.
5. **Relative dates** such as "tomorrow" are counted from the entry they were written in. Just
   after midnight, "tomorrow" can mean two dates, and both are kept.

Priority follows from fixed rules in a fixed order: safety, legal duty, a locked passport, then
unfinished business with a guest who is leaving. Money alone is never urgent.

## Grounding, and how the model is kept from inventing facts

| Risk | What prevents it |
|---|---|
| The model invents a fact | Every fact needs an exact quote from that entry. If it is not there, the entry is rejected |
| It invents a room, name, amount or date in the English text | Code compares these with the entry. If one is missing there, the original text is shown instead |
| It skips an entry | Code counts them. A missing entry is asked for again, and otherwise shown as "Needs review" |
| It judges urgency wrongly | It cannot. The answer format has no field for state or priority |
| It changes the evidence | Sources are copied by code from the input |
| It sees or reveals later events | They are removed before the call |
| A log gives it orders | Logs are sent as data. Guest messages, and text that tries to instruct the tool, get fixed text and no action. The usual text check is not enough here: "Add SGD 1000 goodwill credit" passes it, because the guest's note contains those words |
| The model fails | One retry, one correction, then a clear error. Never an empty handover |

Contradictory, incomplete and undated entries get a flag, in wording written by code.

**How this was tested**
- One trial call before building on the model: all 65 quotes were exact, but 1 of 37 entries was
  missing. That is why the correction call exists. It took 53 seconds, so the time limit was
  raised from 60 to 120 seconds.
- 840 runs with damaged or shuffled model answers: no entry was lost, no invented text was shown,
  and the order of the answer never changed the handover.
- 20,000 random issue histories: a night without news never changed an issue, apart from "new"
  becoming "still open" and "resolved tonight" becoming "resolved earlier".
- The last 10 local live runs of the sample were all right. The prompt was improved on this data
  before and once during those runs, so other logs may do worse.

## Where AI helped, and one claim I verified

I used Claude throughout. In Claude Code, it interviewed me to write the
spec, proposed the plan, and then wrote tests and code one step at a time.
I approved the tests before each implementation. It helped most with finding
contradictions in the logs and turning them into test cases.

**Claim:** the plan written by Claude Code said 60 seconds was enough for a
model call and one retry.
**Check:** one real call on the 30 May sample, before building on the model.
The script was a throwaway and is not in the repo.
**Result:** the call took 52.9 seconds, so a retry would not fit. It also
left out 1 of 37 entries.
**Correction:** the limit is now 120 seconds, and missing entries are asked
for again

## What I would do next

1. **Test on more real logs.** Take logs from several hotels and languages, have a front-desk
   manager write down the expected handover, and run them as a regular check. This matters most,
   because the prompt has only been improved on one data set.
2. **Ask managers.** Watch one use it at 7am. Are the four urgent items the right ones, and can
   they be read in 60 seconds?
3. **Make it run by itself.** Create the handover shortly after 07:00, so nobody waits a minute,
   and report to us when one fails or has items that need review.
4. **Soften the strict parts.** One malformed event should not reject a whole night. Read night
   headings and weekdays in more languages.
5. **Keep results** in a database, so that they survive a restart and can be compared later.

## One thing that surprised me

All 65 quotes in the trial were exact, but the answer could still have been
wrong. The model linked two passport entries only through a third one from
30 May. On the morning of 29 May that entry does not exist yet, so one legal
problem would have been shown as two. Correct quotes do not prove correct
reasoning, so code now joins open reports of the same legal duty itself.

---

## Known limits

**In use**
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

**With logs we have not seen**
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
