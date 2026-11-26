---
url: http://localhost:4100/drafts/1
mode: testing
max_steps: 40
---

# Draft title survives reload

Regression test approved in Once Upon a Fail. Kane runs the `## ` steps below; Once Upon a Fail restores
the starting state before each run and treats `Check:` steps as the behavior under test.

- **Report:** I changed the title of my draft and clicked Save. It looked right until I refreshed, then the old title came back.
- **Starting state:** A demo draft (id 1) exists with the title "Monday notes". Reset via the drafts fixture before the run.
- **Setup:** `POST /__fixtures/reset`
- **Expected result:** After reloading, the input labeled "Title" contains "Friday notes".
- **Evidence of the bug:** After reloading, the input labeled "Title" contains "Monday notes" (the old title is back).

## Open the draft
Open the draft page and verify the input labeled "Title" contains "Monday notes".

## Change the title
Clear the input labeled "Title" and type "Friday notes".

## Save the draft
Click the "Save" button.

## Reload the page
Reload the browser page.

## Check: Title after reload
Verify the input labeled "Title" contains exactly "Friday notes".
