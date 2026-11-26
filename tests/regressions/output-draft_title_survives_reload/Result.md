---
test: ../draft_title_survives_reload_test.md
status: failed
started: 2026-11-26T16:55:54.163Z
duration_s: 90
session_id: b3535da8-9eaa-43ae-8219-1fc7e6216c2b
---

# Draft title survives reload — Result

## Open the draft ✓ passed (18.6s)
md5: ac5beef8be8cf14d18301b855da45aee
Open the draft page and verify the input labeled "Title" contains "Monday notes".

## Change the title ✓ passed (17.7s)
md5: 89477ba9387aec71203611b9bc5e5316
Clear the input labeled "Title" and type "Friday notes".

## Save the draft ✓ passed (11.8s)
md5: 19e2ea024e5f69a2e2e4acfcfe9fd2ab
Click the "Save" button.

## Reload the page ✓ passed (14.1s)
md5: 5277d169fc10a1717d092e61b3cacff4
Reload the browser page.

## Check: Title after reload ✗ failed (21.6s)
md5: bc154861871e7223711208aaf54737b7
Reason: Final verification failed: "the input labeled "Title" contains exactly "Friday notes"" — bug verdict: Title assertion ran against unchanged draft [automation_bug/state_transition_bug, confidence 0.93]
Verify the input labeled "Title" contains exactly "Friday notes".
