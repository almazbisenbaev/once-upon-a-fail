// Puts the demo back at the start: reintroduces the save bug, restores the draft
// fixture and clears the last Once Upon a Fail result. Saved tests are kept.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
fs.copyFileSync(path.join(root, 'draft-editor/demo/store.buggy.js'), path.join(root, 'draft-editor/store.js'));
fs.mkdirSync(path.join(root, 'draft-editor/data'), { recursive: true });
fs.copyFileSync(path.join(root, 'draft-editor/fixtures/drafts.json'), path.join(root, 'draft-editor/data/drafts.json'));
fs.rmSync(path.join(root, '.once-upon-a-fail/last-run.json'), { force: true });
fs.rmSync(path.join(root, 'ONCE-UPON-A-FAIL-RESULT.md'), { force: true });
console.log('Demo reset: save bug restored in draft-editor/store.js, fixture restored, last result cleared.');
