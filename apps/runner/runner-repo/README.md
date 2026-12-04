# HireMind runner

Sandbox for HireMind hidden tests. This repository is generated from the HireMind monorepo
(`apps/runner`) by `scripts/publish-runner-repo.mjs`; do not edit it by hand.

The HireMind API dispatches `.github/workflows/run.yml` with a single `request` input
(base64url runner request). The workflow mints a read-only installation token, runs
`node dist/cli.js run`, and the CLI posts a signed result back to the API.

Required secrets: `APP_ID`, `APP_PRIVATE_KEY`, `HIDDEN_TESTS_KEY`, `RUNNER_SHARED_SECRET`.

`APP_ID` and `APP_PRIVATE_KEY` are also passed to the CLI (`GITHUB_APP_ID`,
`GITHUB_APP_PRIVATE_KEY`): for company repos (F4.6) it mints a read-only installation token,
scoped to one repository, for the installation id carried by the request.
