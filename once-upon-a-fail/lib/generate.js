// Turns a bug report into one proposed scenario. Uses the local Claude Code CLI
// (`claude -p`) when available, otherwise a plain template the developer edits.
const { spawn } = require('child_process');
const os = require('os');

const SYSTEM = `You turn a customer bug report into ONE browser regression test for Kane CLI,
an AI browser agent that reads plain-English steps.

Return ONLY a JSON object, no prose, with this shape:
{
  "name": "short test name, e.g. Draft title survives reload",
  "startPath": "path on the target to open first, e.g. /drafts/1",
  "startingState": "plain sentence describing the data that must exist before the run",
  "setup": {"method": "POST", "path": "/__fixtures/reset"} or null,
  "steps": [
    {"kind": "action", "title": "Open the draft", "text": "..."},
    {"kind": "check", "title": "Title after reload", "text": "Verify ..."}
  ],
  "expected": "the visible result that proves the app works",
  "bugEvidence": "the visible result that proves the bug is present",
  "assumptions": ["each guess you made that the developer should confirm"]
}

Rules:
- Use concrete values. If the report does not name the new value a user typed, pick a short
  realistic one (e.g. "Friday notes") and list it as an assumption.
- The first action step opens the start page and verifies the starting state is visible
  (e.g. the title field contains the fixture value). Do not include URLs in steps.
- Actions are one user interaction each: type, click, reload. Keep text to one or two sentences.
- Check the durable outcome, not a transient toast: for persistence bugs, reload first and then
  verify the field value. Exactly one "check" step, last, starting with "Verify".
- Make checks unambiguous for the agent: name the control by its visible label and type
  (e.g. 'the input labeled "Title"', not "the title", which could mean the page title) and
  test ONE exact condition (e.g. 'contains exactly "Friday notes"'), without "and not" clauses.
- "expected": if the developer supplied expected behavior, make it concrete with your values.
  If they did not and the report does not make it obvious, set "expected" to "" and say so in
  assumptions. Never invent expected behavior that contradicts the report.
- Use the fixtures listed for the target for the starting state and setup when they fit.
  If none fit, set setup to null and describe the needed state.`;

function buildPrompt({ url, description, expected, fixtures }) {
  return [
    `Target URL: ${url}`,
    `Bug report (what the user did and what happened):\n${description}`,
    `Expected behavior supplied by the developer: ${expected ? expected : '(not supplied)'}`,
    `Fixtures the target exposes at GET /__fixtures: ${fixtures ? JSON.stringify(fixtures) : '(none found)'}`,
  ].join('\n\n');
}

function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('model reply had no JSON object');
  return JSON.parse(text.slice(start, end + 1));
}

function askClaude(prompt, { timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    // Run outside the workspace so project instructions don't leak into generation.
    const child = spawn('claude', ['-p', '--output-format', 'json', '--model', 'sonnet', '--append-system-prompt', SYSTEM, prompt], {
      cwd: os.tmpdir(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`claude exited ${code}: ${err.slice(-300)}`));
      try {
        resolve(extractJson(JSON.parse(out).result));
      } catch (e) {
        reject(e);
      }
    });
  });
}

async function fetchFixtures(url) {
  try {
    const r = await fetch(new URL('/__fixtures', url), { signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    return (await r.json()).fixtures || null;
  } catch {
    return null;
  }
}

// Fallback when no model is available: a skeleton built from the report's own sentences.
function template({ url, description, expected, fixtures }) {
  const sentences = description.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const did = sentences[0] || description;
  const actions = did
    .replace(/^I\s+/i, '')
    .split(/,?\s+(?:and then|then|and)\s+|,\s+/i)
    .filter(Boolean)
    .map((part) => part.replace(/\bmy\b/gi, 'the').replace(/\.$/, ''))
    .map((part) => ({ kind: 'action', title: part[0].toUpperCase() + part.slice(1), text: `${part[0].toUpperCase() + part.slice(1)}.` }));
  if (/refresh|reload/i.test(description)) {
    actions.push({ kind: 'action', title: 'Reload the page', text: 'Reload the page and wait for it to finish loading.' });
  }
  const fixture = fixtures && fixtures[0];
  return {
    name: (expected || did).replace(/[.!?]+$/, '').slice(0, 60),
    startPath: new URL(url).pathname,
    startingState: fixture ? `${fixture.description} Restore that fixture before each run.` : '',
    setup: fixture ? { method: 'POST', path: '/__fixtures/reset' } : null,
    steps: [
      { kind: 'action', title: 'Open the start page', text: 'The page under test is open. Verify it has finished loading.' },
      ...actions,
      { kind: 'check', title: 'Expected result', text: expected ? `Verify ${expected.replace(/^verify\s+/i, '')}` : '' },
    ],
    expected: expected || '',
    bugEvidence: sentences.slice(1).join(' '),
    assumptions: ['Generated from a template because the Claude CLI was not available. Replace vague steps with exact values.'],
  };
}

function normalize(raw, input) {
  const base = new URL(input.url);
  const startPath = raw.startPath && raw.startPath.startsWith('/') ? raw.startPath : base.pathname;
  const steps = (raw.steps || []).map((s) => ({
    kind: s.kind === 'check' ? 'check' : 'action',
    title: String(s.title || '').trim(),
    text: String(s.text || '').trim(),
  }));
  return {
    name: String(raw.name || 'Bug report regression').trim(),
    url: new URL(startPath + (startPath === base.pathname ? base.search : ''), base).toString(),
    report: input.description.trim(),
    startingState: String(raw.startingState || '').trim(),
    setup: raw.setup && raw.setup.path ? { method: String(raw.setup.method || 'POST').toUpperCase(), path: raw.setup.path } : null,
    steps,
    expected: String(raw.expected || '').trim(),
    bugEvidence: String(raw.bugEvidence || '').trim(),
    assumptions: Array.isArray(raw.assumptions) ? raw.assumptions.map(String) : [],
  };
}

async function generateScenario(input) {
  const fixtures = await fetchFixtures(input.url);
  const ctx = { ...input, fixtures };
  try {
    const raw = await askClaude(buildPrompt(ctx));
    return { scenario: normalize(raw, input), generator: 'claude', fixtures };
  } catch (e) {
    return { scenario: normalize(template(ctx), input), generator: 'template', generatorError: e.message, fixtures };
  }
}

module.exports = { generateScenario };
