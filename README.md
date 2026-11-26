# Once Upon a Fail: turn a bug report into a regression test

Paste a customer bug report. Once Upon a Fail proposes one plain-English browser test, you correct and
approve it, then **Kane CLI** runs it to reproduce the bug. The failed step, expected value and
value Kane observed go to your coding agent. After the agent fixes the app, you rerun **the same
saved file** to verify the fix, and again before every release.

```
report ─▶ generated scenario ─▶ you edit + approve ─▶ tests/regressions/<name>_test.md
                                                          │
          ┌───────────── kane-cli testmd run ◀────────────┘  (fixture restored first)
          ▼
  REPRODUCED / PASSED / INCONCLUSIVE / INTERRUPTED ─▶ ONCE-UPON-A-FAIL-RESULT.md ─▶ coding agent ─▶ rerun
```

## Requirements

- Node 20+ (no npm dependencies)
- `kane-cli` installed and logged in (`kane-cli login`; check with `kane-cli whoami`)
- Optional: the `claude` CLI (Claude Code). It generates the scenario and can fix the app from the
  UI. Without it, Once Upon a Fail falls back to a template scenario, and you paste the agent prompt into
  any agent.

## Run the demo

```bash
npm run reset-demo   # puts the save bug back, restores the fixture, clears the last result
npm start            # prints: Open Once Upon a Fail at http://localhost:4200
```

`npm start` runs two apps: Once Upon a Fail on port 4200 and the sample draft editor (the app under test)
on port 4100. You only need to open Once Upon a Fail. The editor is the target you pick inside it, just as
a staging site would be.

http://localhost:4200 opens the landing page; the app itself lives at http://localhost:4200/app.

1. Open http://localhost:4200 and click **Try the demo** (or go straight to http://localhost:4200/app). Once Upon a Fail selects the sample editor, fills
   in its URL and the sample customer report. **Open sample editor ↗** lets you try the bug by
   hand. (To use your own app, click **Test my app** and enter its URL instead.
   `http://localhost:4200/app#demo` opens with the demo preselected.)
2. Click **Generate test** and review the scenario: starting state ("Monday notes" fixture,
   restored with `POST /__fixtures/reset`), the actions, and the check after reload. Edit any step.
   If the expected result is empty, **Approve** stays disabled until you supply it.
3. **Approve & save test** writes `tests/regressions/draft_title_survives_reload_test.md`.
4. **Run test**. Kane opens the draft, types "Friday notes", saves, reloads, and fails the check:
   *expected "Friday notes", observed "Monday notes"* → **Bug reproduced**.
5. **Ask Claude Code to fix it**. The agent reads `ONCE-UPON-A-FAIL-RESULT.md` and fixes
   `draft-editor/store.js`. The editor restarts on change.
6. **Rerun the saved test**: same file, same starting state → **Passed**.

From the terminal, the same rerun is:

```bash
npm run rerun                                        # = node once-upon-a-fail/bin/once-upon-a-fail.js run tests/regressions/draft_title_survives_reload_test.md
node once-upon-a-fail/bin/once-upon-a-fail.js run <file>_test.md --target http://staging:4100   # another build, same steps
node once-upon-a-fail/bin/once-upon-a-fail.js run <file>_test.md --headless
```

Exit codes: `0` passed, `1` check failed or inconclusive, `2` interrupted.

## Outcomes

| Outcome | Meaning |
| --- | --- |
| **Reproduced** | A `Check:` step failed: the app showed the reported behavior. Evidence includes Kane's observed value. |
| **Passed** | Every step passed, including the check. After a fix, the repair is verified. If this happens before a fix, the report wasn't reproduced under these conditions. |
| **Inconclusive** | An action step failed before the check ran, for example because the fixture wasn't in place or a button is missing. Says nothing about the bug. |
| **Interrupted** | The app was never judged: target unreachable (checked before Kane starts, so no credits are spent), setup request failed, Kane error (exit 2), or cancel/timeout (exit 3). |

## The saved test file

The file is a normal Kane `*_test.md`, so `kane-cli testmd run` also runs it directly. Kane reads
the frontmatter and the `## ` steps. Once Upon a Fail also reads the preamble, which Kane ignores: the
report, starting state, setup request, expected result and bug evidence. A step whose heading starts
with `Check:` is the behavior under test. Generating a new scenario never changes a saved file; only
**Approve** writes it. Kane keeps its recordings in `tests/regressions/output-<name>/`. Commit those
with the test so later runs replay the approved steps. Approving *different* steps for an existing
test clears its recordings, so Kane records the new version fresh instead of replaying the old one.
Approving the same steps again keeps them.

## Agent feedback

Every run writes:

- `ONCE-UPON-A-FAIL-RESULT.md`: outcome, scenario, failed step, expected vs observed, what to do next
- `.once-upon-a-fail/last-run.json` and `.once-upon-a-fail/runs/*.json`: the same, structured

`AGENTS.md` and `CLAUDE.md` tell any coding agent in the workspace to read these, fix the app (never
the test or fixtures), and rerun the same file.

## Layout

```
once-upon-a-fail/server.js          UI + API (intake, preview, approve, run, agent handoff, SSE)
once-upon-a-fail/public/            landing.html (served at /) and app.html (served at /app)
once-upon-a-fail/lib/generate.js    report → scenario (claude -p, template fallback)
once-upon-a-fail/lib/scenario.js    scenario ⇄ *_test.md
once-upon-a-fail/lib/runner.js      preflight, fixture restore, kane-cli, classification, feedback files
once-upon-a-fail/bin/once-upon-a-fail.js    CLI: run / list
draft-editor/               demo app; the bug lives in store.js (pristine copy in demo/)
tests/regressions/          approved tests
```

## Notes

- If a replayed step fails, Kane's adaptive heal re-authors the run once. On a real regression you
  may see the steps run twice before the check fails again. The first step re-verifies the starting
  state, so a heal can't turn a stale state into a false pass.
- Kane's own bug triage can label a failure differently, for example as "test data issue". Once Upon a Fail
  classifies the outcome from which step failed and what Kane observed.
