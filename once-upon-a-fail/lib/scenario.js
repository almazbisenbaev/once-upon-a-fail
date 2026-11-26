// A scenario is the approved regression test. On disk it is a Kane *_test.md file:
// Kane reads the frontmatter and the `## ` steps; Once Upon a Fail also reads the preamble
// (everything before the first step, which Kane ignores) for the starting state,
// expected result and bug evidence.
const fs = require('fs');
const path = require('path');

const CHECK_PREFIX = 'Check:';
const FIELDS = [
  ['report', 'Report'],
  ['startingState', 'Starting state'],
  ['setup', 'Setup'],
  ['expected', 'Expected result'],
  ['bugEvidence', 'Evidence of the bug'],
];

function slugify(text) {
  return String(text || 'scenario')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'scenario';
}

function oneLine(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function formatSetup(setup) {
  return setup && setup.path ? `\`${(setup.method || 'POST').toUpperCase()} ${setup.path}\`` : 'none';
}

function parseSetup(value) {
  const m = String(value || '').replace(/`/g, '').trim().match(/^(GET|POST|PUT|DELETE|PATCH)\s+(\S+)/i);
  return m ? { method: m[1].toUpperCase(), path: m[2] } : null;
}

// Validation shared by the UI (before approval) and the runner (before spending a run).
function problems(s) {
  const out = [];
  if (!oneLine(s.name)) out.push('Give the test a name.');
  try {
    const u = new URL(s.url);
    if (!/^https?:$/.test(u.protocol)) out.push('The target URL must be http or https.');
  } catch {
    out.push('The target URL is not a valid URL.');
  }
  if (!oneLine(s.expected)) out.push('The expected result is missing. Say what the user should see when the app works.');
  const steps = (s.steps || []).filter((st) => oneLine(st.text));
  if (!steps.length) out.push('Add at least one step.');
  if (!steps.some((st) => st.kind === 'check')) out.push('Add a check step that verifies the expected result.');
  return out;
}

function toMarkdown(s) {
  const lines = [
    '---',
    `url: ${s.url}`,
    'mode: testing',
    `max_steps: ${s.maxSteps || 40}`,
    '---',
    '',
    `# ${oneLine(s.name)}`,
    '',
    'Regression test approved in Once Upon a Fail. Kane runs the `## ` steps below; Once Upon a Fail restores',
    'the starting state before each run and treats `Check:` steps as the behavior under test.',
    '',
  ];
  for (const [key, label] of FIELDS) {
    const value = key === 'setup' ? formatSetup(s.setup) : oneLine(s[key]);
    if (key === 'report' && !value) continue;
    lines.push(`- **${label}:** ${value || '—'}`);
  }
  for (const step of s.steps) {
    if (!oneLine(step.text)) continue;
    const title = oneLine(step.title) || (step.kind === 'check' ? 'Expected result' : 'Step');
    lines.push('', `## ${step.kind === 'check' ? `${CHECK_PREFIX} ${title.replace(/^check:\s*/i, '')}` : title.replace(/^check:\s*/i, '')}`);
    lines.push(String(step.text).trim());
  }
  return lines.join('\n') + '\n';
}

function fromMarkdown(md, file) {
  const s = { file, steps: [], setup: null, maxSteps: 40 };
  let rest = md;
  const fm = md.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    rest = md.slice(fm[0].length);
    for (const line of fm[1].split('\n')) {
      const m = line.match(/^(\w+):\s*(.*)$/);
      if (!m) continue;
      if (m[1] === 'url') s.url = m[2].trim();
      if (m[1] === 'max_steps') s.maxSteps = Number(m[2]) || 40;
    }
  }
  const firstStep = rest.search(/^## /m);
  const preamble = firstStep === -1 ? rest : rest.slice(0, firstStep);
  const title = preamble.match(/^# (.+)$/m);
  s.name = title ? title[1].trim() : path.basename(file || 'scenario', '_test.md');
  for (const [key, label] of FIELDS) {
    const m = preamble.match(new RegExp(`^- \\*\\*${label}:\\*\\*\\s*(.*)$`, 'm'));
    if (!m) continue;
    const value = m[1].trim() === '—' ? '' : m[1].trim();
    if (key === 'setup') s.setup = parseSetup(value);
    else s[key] = value;
  }
  if (firstStep !== -1) {
    for (const block of rest.slice(firstStep).split(/^## /m).filter(Boolean)) {
      const [heading, ...body] = block.split('\n');
      const isCheck = heading.trim().startsWith(CHECK_PREFIX);
      s.steps.push({
        title: isCheck ? heading.trim().slice(CHECK_PREFIX.length).trim() : heading.trim(),
        heading: heading.trim(),
        kind: isCheck ? 'check' : 'action',
        text: body.join('\n').trim(),
      });
    }
  }
  return s;
}

function readScenario(file) {
  return fromMarkdown(fs.readFileSync(file, 'utf8'), file);
}

// Kane keeps replay recordings in output-<stem>/ next to the test. They belong to the
// version that was recorded, so approving different steps clears them and Kane authors
// the new version fresh instead of replaying, failing and healing the old one.
function writeScenario(dir, s) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${slugify(s.slug || s.name)}_test.md`);
  const markdown = toMarkdown(s);
  const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const recordings = path.join(dir, `output-${path.basename(file, '_test.md')}`);
  let clearedRecordings = false;
  if (previous !== null && previous !== markdown && fs.existsSync(recordings)) {
    fs.rmSync(recordings, { recursive: true, force: true });
    clearedRecordings = true;
  }
  fs.writeFileSync(file, markdown);
  return { file, clearedRecordings };
}

module.exports = { toMarkdown, fromMarkdown, readScenario, writeScenario, problems, slugify, parseSetup, formatSetup };
