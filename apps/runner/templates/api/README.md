# HireMind challenge · API

Your task is described in **`CHALLENGE.md`** (user stories, acceptance criteria and the public
HTTP contract). This repository is the starting point: a minimal Fastify + TypeScript API.

## Requirements

- Node.js 22 (see `.nvmrc`)
- npm (use `npm install`; keep `package-lock.json` committed, it is used to install your
  dependencies when your solution is evaluated)

## Commands

```bash
npm install      # install dependencies
npm start        # start the API on PORT (default 3000)
npm run dev      # start with reload on change
npm test         # run your own tests (vitest)
npm run typecheck
```

## Rules of the evaluation

- `npm start` must start the server and listen on `process.env.PORT` (default 3000) on `0.0.0.0`.
- `GET /health` must keep answering `200 {"status":"ok"}`; it is used to know your API is up.
- Your API runs without internet access and with a read-only file system (only `/tmp` is
  writable). Keep data in memory or under `/tmp`.
- Install scripts (`postinstall` and friends) are not executed.
- Only the public contract in `CHALLENGE.md` is tested; the internal design is up to you.

## Structure

```
src/
  app.ts          # builds the Fastify app (register your routes here)
  server.ts       # entry point: listens on PORT
  routes/         # one file per group of routes
test/             # your tests
```
