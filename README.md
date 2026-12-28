# Night-Shift Handover

A service that turns hotel night logs into an action-first morning handover.
Only the health check exists so far. See `docs/PLAN.md` for progress.

Public URL: https://vouch-handover.onrender.com

## Run locally

Needs Node.js 22 or later.

```
npm install
npm run dev
```

The server listens on port 3000. Set `PORT` to change it.

```
curl http://localhost:3000/health
```

A healthy server answers `{"status":"ok"}`.

## Checks

| Command | What it does |
|---|---|
| `npm run check` | Types, lint and tests |
| `npm run build` | Compiles to `dist` |
| `npm start` | Runs the compiled server |

## Deploy on Render

The service was created by hand in Render, with these settings:

| Setting | Value |
|---|---|
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm start` |
| Health check path | `/health` |
| Environment variable | `NODE_VERSION` = `22` |

The build needs TypeScript, which is a dev dependency. Render sets `PORT` itself.
By default, each push to `main` deploys again.
