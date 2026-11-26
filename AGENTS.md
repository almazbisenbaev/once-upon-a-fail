# Agent instructions

This workspace uses **Once Upon a Fail**: bug reports become approved Kane CLI regression tests in
`tests/regressions/*_test.md`.

## When a Once Upon a Fail run has failed

1. Read `ONCE-UPON-A-FAIL-RESULT.md` (human-readable) or `.once-upon-a-fail/last-run.json` (structured). They hold
   the approved scenario, the failed step, the expected value and the value Kane observed.
2. If the outcome is `REPRODUCED`, fix the cause in the app under test (`draft-editor/` in the demo).
3. Do **not** edit the approved test (`tests/regressions/`), the fixtures (`draft-editor/fixtures/`),
   `once-upon-a-fail/`, or `draft-editor/demo/` to make the check pass. The test is the spec.
4. Verify by rerunning the same file:
   `node once-upon-a-fail/bin/once-upon-a-fail.js run tests/regressions/<name>_test.md`
   Exit code 0 = passed, 1 = check failed / inconclusive, 2 = interrupted (app unreachable, Kane error).

If the outcome is `INTERRUPTED` or `INCONCLUSIVE`, the run did not judge the app's behavior: fix the
environment or the steps rather than the app.
