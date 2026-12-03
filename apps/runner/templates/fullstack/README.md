# Fullstack challenge

**Your task is in [`CHALLENGE.md`](./CHALLENGE.md).** It lists the user stories, their acceptance
criteria and the public API contract. This README only explains the starter.

## Stack

- Node 22 (see `.nvmrc`), TypeScript.
- API: [Fastify](https://fastify.dev) in `src/server`.
- UI: React built with [Vite](https://vite.dev) in `src/web`.
- One process serves both: the API under `/api/*`, the UI at `/`, and `GET /health`.

You are free to change the internal design, add files and add dependencies (keep
`package-lock.json` in sync with `npm install`). What must keep working:

| Requirement                                                    | Why                                     |
| -------------------------------------------------------------- | --------------------------------------- |
| `npm ci` then `npm start` starts the app                       | That is how your solution is run        |
| It listens on `process.env.PORT` (default `3000`) on `0.0.0.0` | The tests reach it over the network     |
| `GET /health` returns `200 {"status":"ok"}`                    | Used to know the app is up              |
| No external network at runtime (no CDNs, no external APIs)     | Tests run offline                       |
| Data may live in memory                                        | The app starts fresh for every test run |

## Commands

```bash
npm ci          # install exactly what the lockfile says
npm start       # builds if sources changed, then serves on http://localhost:3000
npm run build   # typecheck + build UI (dist/web) + build server (dist/server)
npm run typecheck
```

## Layout

```
src/server/index.ts   entry point (port, host, graceful shutdown)
src/server/app.ts     Fastify app: /health, /api, static UI and SPA fallback
src/server/routes.ts  your API routes (mounted under /api)
src/web/index.html    UI entry
src/web/App.tsx       your UI
scripts/start.mjs     build-if-needed + start
```

## How the UI is tested

Your solution is checked end to end with a real browser (Playwright), black box: the tests only
use the UI and the HTTP contract, never your internal code. To make that reliable:

1. **Roles and accessible names first.** Tests look for elements the way a user does:
   `getByRole('button', { name: 'Add book' })`, `getByLabel('Title')`, `getByRole('heading')`,
   `getByRole('list', { name: '...' })`. Use semantic HTML: real `<button>`, `<label for>` or
   `aria-label` on every input, `<ul>`/`<li>` for lists, `role="alert"` for errors. Use the
   exact visible texts and labels given in `CHALLENGE.md`.
2. **`data-testid` second.** When something has no natural role or name (a counter, a status
   badge), `CHALLENGE.md` gives a `data-testid`. Use it exactly as written. Conventions:
   - kebab-case, `<thing>` or `<thing>-<part>`: `book-list`, `book-item`, `book-status`,
     `stats-total`.
   - Repeated items share one test id (`book-item`); tests tell them apart by their text.
   - Test ids are a contract: do not rename them, and do not put them on wrapper elements that
     hide the real content.
3. **No artificial delays.** Show results as soon as the API answers; tests wait up to a few
   seconds per step.
