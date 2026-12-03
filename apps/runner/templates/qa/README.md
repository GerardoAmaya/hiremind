# HireMind challenge · QA

The specification is in **`CHALLENGE.md`** (user stories, acceptance criteria in Gherkin and the
public HTTP contract). This repository contains a Fastify + TypeScript service that is supposed
to implement it. **It has defects.** Your job is to find them by testing the service as a black
box, write automated tests that prove them, and report them.

## Requirements

- Node.js 22 (see `.nvmrc`)
- npm (use `npm install`; keep `package-lock.json` committed)

## Commands

```bash
npm install      # install dependencies
npm start        # start the service on PORT (default 3000)
npm test         # run your tests against the running service (vitest)
npm run typecheck
```

Your tests talk to the service over HTTP. Start it in one terminal and run the tests in another:

```bash
npm start                                           # terminal 1
npm test                                            # terminal 2, uses http://127.0.0.1:3000
CHALLENGE_BASE_URL=http://127.0.0.1:4000 npm test   # or point the tests at another URL
```

## What to deliver

1. **Tests** in `tests/**/*.test.ts` (vitest). Use the helper in `tests/support/api.ts` and only
   `process.env.CHALLENGE_BASE_URL` as the address: never hardcode a host or port.
   - Name each test after what it checks, starting with the story and criterion it covers:
     `[HU-1][AC-2] rejects a percentage above the maximum with 400`.
   - Assert the **expected** behavior from `CHALLENGE.md`: a test that finds a bug fails against
     this service and passes against a correct one.
   - Keep tests independent: the server is shared and keeps state, so create your own data with
     unique values and do not assume an empty list.
2. **`BUGS.md`**: one row per defect with endpoint, steps to reproduce, expected and actual
   result, and severity.

## How your work is evaluated

- Your tests run against a **correct implementation** of the same contract and against versions
  of the service that contain one defect each. A test that fails on the correct implementation is
  a false positive; a defect counts as found when one of your tests passes on the correct
  implementation and fails on the version with that defect.
- The tests run without internet access and with a read-only file system (only `/tmp` is
  writable). Install scripts (`postinstall` and friends) are not executed.
- Coverage of the acceptance criteria, clarity of the bug reports and how you prioritize them
  also count.

You may read and run the service's code, but you do not need to fix it: changes under `src/` are
not evaluated.

## Structure

```
src/              # the service under test (Fastify)
tests/
  health.test.ts  # example test
  support/api.ts  # tiny HTTP client (fetch + CHALLENGE_BASE_URL)
BUGS.md           # your bug report
vitest.config.ts  # test runner configuration
```
