// Draft persistence. Drafts live in data/drafts.json so they survive restarts.
const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, 'data', 'drafts.json');
const FIXTURE_FILE = path.join(__dirname, 'fixtures', 'drafts.json');

// Fields a client may change through PUT /api/drafts/:id.
const EDITABLE_FIELDS = ['body'];

function load() {
  if (!fs.existsSync(DATA_FILE)) resetToFixture();
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function save(db) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function resetToFixture() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.copyFileSync(FIXTURE_FILE, DATA_FILE);
}

function getDraft(id) {
  return load().drafts[id] || null;
}

function updateDraft(id, changes) {
  const db = load();
  const draft = db.drafts[id];
  if (!draft) return null;
  for (const field of EDITABLE_FIELDS) {
    if (typeof changes[field] === 'string') draft[field] = changes[field];
  }
  draft.updatedAt = new Date().toISOString();
  save(db);
  // Echo what the client sent so the editor can show it as saved.
  return { ...draft, ...changes };
}

module.exports = { getDraft, updateDraft, resetToFixture };
