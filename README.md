# Night-Shift Handover

Turns a hotel's night logs into a morning handover that starts with what needs action. It
reads structured events and free text, also when the text is not in English, follows each issue
over several nights, and shows the original log entry behind every statement.

- **Browser view:** https://vouch-handover.onrender.com
- **API:** `POST https://vouch-handover.onrender.com/handover`

A new handover takes about a minute, because a language model reads the logs. Repeating the
same request is instant. After a quiet period, the server may first need a moment to start.

## Try it

**In the browser:** open the page, choose a morning, and select "Create handover". It starts
with the sample data. "Use other data" at the bottom takes your own.

**With curl** (Linux, macOS or Git Bash), for the sample data and the morning of 30 May 2026:

```
curl -s https://vouch-handover.onrender.com/sample |
  curl -s https://vouch-handover.onrender.com/handover \
    -H 'Content-Type: application/json' --data-binary @-
```

For the morning of 29 May 2026:

```
curl -s https://vouch-handover.onrender.com/sample |
  sed 's/"morningDate":"[^"]*"/"morningDate":"2026-05-29"/' |
  curl -s https://vouch-handover.onrender.com/handover \
    -H 'Content-Type: application/json' --data-binary @-
```

For your own data, send the same four fields:

```json
{
  "hotel": { "id": "lumen-sg", "name": "Lumen Boutique Hotel", "timezone": "+08:00" },
  "events": [],
  "proseText": "",
  "morningDate": "2026-05-30"
}
```

`events` has the format of `data/events.json`, and `proseText` that of `data/night-logs.md`.
The timezone is an offset such as `+08:00`, not a name.

## What you get

| Field | Meaning |
|---|---|
| `items` | The handover. Each item has a `priority` (`act`, `pending`, `fyi`), a `state`, a `text`, sometimes an `action`, `flags` for anything uncertain, and `refs` to its sources |
| `sources` | For every ref, the original log text, word for word |
| `otherText` | Log text with nothing to report, such as greetings |
| `warnings` | Problems with the feed, such as a night without entries |

Errors have a `code`, a `message`, and a `requestId` that finds the request in the log.
`docs/SPEC.md` describes the behaviour in full, and `DECISIONS.md` the reasons and limits.

## Run locally

Needs Node.js 22.9 or later.

```
npm install
cp .env.example .env
npm run dev
```

Put your API key in `.env` before you start the server. It does not start when a
required setting is missing. `.env.example` explains every setting. Then open
http://localhost:3000. Each new handover costs about $0.10.

| Command | What it does |
|---|---|
| `npm run check` | Types, lint and tests. Never calls the model |
| `npm run check:live` | Compares real model answers with the expected results. Costs about $0.70. See `test/live` for ways to run less |
| `npm run build` | Compiles to `dist` |
| `npm start` | Runs the compiled server |

## Deploy on Render

The service was created by hand in Render, with these settings:

| Setting | Value |
|---|---|
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm start` |
| Health check path | `/health` |
| Environment variables | `NODE_VERSION` = `22`, `LLM_PROVIDER`, `LLM_MODEL`, `ANTHROPIC_API_KEY`, `TRUSTED_PROXY_HOPS` |

To use OpenAI instead, set `LLM_PROVIDER=openai`, an OpenAI model that supports structured
outputs, and `OPENAI_API_KEY`. This passes the automated tests but has never been tried with the
real service. Run `npm run check:live` with these settings before you rely on it.

The build needs TypeScript, which is a dev dependency. Render sets `PORT` itself. By default,
each push to `main` deploys again.

`TRUSTED_PROXY_HOPS` is the number of proxies in front of the server. To find it, open the
page and look at `remoteAddress` in the Render log. Raise the number by one until your own
public address appears there, and no further. While it is too low, all visitors share one
rate limit.
