# Night-Shift Handover

A service that turns hotel night logs into an action-first morning handover.
See `docs/SPEC.md` for how it behaves and `docs/PLAN.md` for progress.

Public URL: https://vouch-handover.onrender.com

## Run locally

Needs Node.js 22.9 or later.

```
npm install
cp .env.example .env
npm run dev
```

Put your Anthropic API key in `.env` before you start the server. It does not start when a
required setting is missing. `.env.example` lists every setting.

The server listens on port 3000. Set `PORT` to change it.

```
curl http://localhost:3000/health
```

A healthy server answers `{"status":"ok"}`.

Open http://localhost:3000 for the browser view. It starts with the sample data. Each new
handover asks the real model, which takes about a minute and costs about $0.10.

## Checks

| Command | What it does |
|---|---|
| `npm run check` | Types, lint and tests |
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

`TRUSTED_PROXY_HOPS` is the number of proxies in front of the server. To find it, send a
request and look at `remoteAddress` in the Render log. Raise the number by one until your own
public address appears there, and no further. While it is too low, all visitors share one
rate limit.

The build needs TypeScript, which is a dev dependency. Render sets `PORT` itself.
By default, each push to `main` deploys again.
