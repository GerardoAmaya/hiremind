# Bug report

One row per defect you found. Keep each row reproducible: someone else should be able to follow
the steps and see the same result. Add a test in `tests/` that fails because of the bug and
mention its name in the steps.

Severity: **HIGH** (wrong money, data or security; blocks a story), **MEDIUM** (a criterion is
not met but there is a workaround), **LOW** (cosmetic or edge case).

| id  | endpoint        | steps                                                     | expected       | actual         | severity |
| --- | --------------- | --------------------------------------------------------- | -------------- | -------------- | -------- |
| B-1 | `POST /example` | 1. Send `{"name":"x"}`. 2. ... (test: `[HU-1][AC-1] ...`) | `201` with ... | `400` with ... | MEDIUM   |
