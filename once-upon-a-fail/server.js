// Once Upon a Fail web UI: report intake, editable test preview, Kane runner, agent handoff.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { generateScenario } = require('./lib/generate');
const { toMarkdown, readScenario, writeScenario, problems } = require('./lib/scenario');
const { runScenario, lastRun, WORKSPACE, RESULT_MD } = require('./lib/runner');

const PORT = Number(process.env.ONCE_UPON_A_FAIL_PORT || 4200);
const TESTS_DIR = path.join(WORKSPACE, 'tests', 'regressions');
const LANDING = path.join(__dirname, 'public', 'landing.html');
const APP = path.join(__dirname, 'public', 'app.html');

function page(res, file) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(fs.readFileSync(file, 'utf8'));
}

function which(cmd, args = ['--version']) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').pop();
  } catch {
    return null;
  }
}
const env = { kane: which(process.env.KANE_CLI || 'kane-cli'), claude: which('claude') };
// The sample draft editor started alongside Once Upon a Fail by `npm start`.
const DEMO_URL = `http://localhost:${process.env.EDITOR_PORT || 4100}/drafts/1`;

async function demoStatus() {
  try {
    const r = await fetch(new URL('/health', DEMO_URL), { signal: AbortSignal.timeout(1500) });
    return { url: DEMO_URL, up: r.ok };
  } catch {
    return { url: DEMO_URL, up: false };
  }
}

// Jobs (Kane runs, agent sessions) stream events to the browser over SSE.
const jobs = new Map();
let activeJob = null;

function createJob(kind) {
  const job = { id: `${kind}-${Date.now()}`, kind, events: [], listeners: new Set(), done: false };
  jobs.set(job.id, job);
  activeJob = job;
  return job;
}

function push(job, ev) {
  job.events.push(ev);
  for (const res of job.listeners) res.write(`data: ${JSON.stringify(ev)}\n\n`);
}

function end(job) {
  job.done = true;
  push(job, { type: 'end' });
  for (const res of job.listeners) res.end();
  job.listeners.clear();
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
    });
  });
}

function testPath(name) {
  const file = path.join(TESTS_DIR, path.basename(name));
  if (!file.endsWith('_test.md') || !fs.existsSync(file)) return null;
  return file;
}

function listTests() {
  if (!fs.existsSync(TESTS_DIR)) return [];
  return fs.readdirSync(TESTS_DIR)
    .filter((f) => f.endsWith('_test.md'))
    .map((f) => {
      const s = readScenario(path.join(TESTS_DIR, f));
      return { file: f, path: path.relative(WORKSPACE, path.join(TESTS_DIR, f)), name: s.name, url: s.url, expected: s.expected };
    });
}

function agentPrompt(result) {
  return [
    'A regression test run by Kane CLI reproduced a reported bug in this workspace.',
    `Read ${path.relative(WORKSPACE, RESULT_MD)}: it has the approved scenario, the failed step, the expected value and the value Kane observed.`,
    'Fix the cause in the app under test (draft-editor/). Do not edit the scenario file, tests/, fixtures, once-upon-a-fail/ or draft-editor/demo/.',
    'Keep the change minimal. You can check the API with curl against http://localhost:4100 (the editor reloads on file changes).',
    `When done, reply with a two-sentence summary of the root cause and the fix. The developer will rerun ${result.scenarioFile} with Kane to verify.`,
  ].join('\n');
}

function startAgent(job, result) {
  const args = [
    '-p', agentPrompt(result),
    '--output-format', 'stream-json', '--verbose',
    '--permission-mode', 'acceptEdits',
    '--allowedTools', 'Read,Edit,Write,Glob,Grep,Bash(curl:*),Bash(node --check:*)',
  ];
  push(job, { type: 'phase', text: 'claude -p (Claude Code) is reading ONCE-UPON-A-FAIL-RESULT.md' });
  const child = spawn('claude', args, { cwd: WORKSPACE, stdio: ['ignore', 'pipe', 'pipe'] });
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === 'assistant') {
        for (const block of ev.message?.content || []) {
          if (block.type === 'text' && block.text.trim()) push(job, { type: 'agent_text', text: block.text.trim() });
          if (block.type === 'tool_use') {
            const input = block.input || {};
            const target = input.file_path ? path.relative(WORKSPACE, input.file_path) : input.command || input.pattern || '';
            push(job, { type: 'agent_tool', tool: block.name, target });
          }
        }
      } else if (ev.type === 'result') {
        push(job, { type: 'agent_done', ok: !ev.is_error, text: ev.result || '' });
      }
    }
  });
  child.stderr.on('data', (d) => push(job, { type: 'agent_log', text: String(d).trim() }));
  child.on('error', (e) => { push(job, { type: 'agent_done', ok: false, text: e.message }); end(job); });
  child.on('close', () => end(job));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === 'GET' && url.pathname === '/') return page(res, LANDING);
    if (req.method === 'GET' && (url.pathname === '/app' || url.pathname === '/app/')) return page(res, APP);
    if (req.method === 'GET' && url.pathname === '/api/env') {
      return send(res, 200, { ...env, demo: await demoStatus(), workspace: WORKSPACE, active: activeJob && !activeJob.done ? activeJob.id : null });
    }
    if (req.method === 'POST' && url.pathname === '/api/generate') {
      const body = await readJson(req);
      if (!body.url || !body.description) return send(res, 400, { error: 'Target URL and bug description are required.' });
      try { new URL(body.url); } catch { return send(res, 400, { error: 'Target URL is not a valid URL.' }); }
      return send(res, 200, await generateScenario(body));
    }
    if (req.method === 'POST' && url.pathname === '/api/preview') {
      const { scenario } = await readJson(req);
      return send(res, 200, { markdown: toMarkdown(scenario), problems: problems(scenario) });
    }
    if (req.method === 'POST' && url.pathname === '/api/approve') {
      const { scenario } = await readJson(req);
      const issues = problems(scenario);
      if (issues.length) return send(res, 400, { error: 'Fix these before approving.', problems: issues });
      const { file, clearedRecordings } = writeScenario(TESTS_DIR, scenario);
      return send(res, 200, { file: path.basename(file), path: path.relative(WORKSPACE, file), markdown: fs.readFileSync(file, 'utf8'), clearedRecordings });
    }
    if (req.method === 'GET' && url.pathname === '/api/tests') {
      return send(res, 200, { tests: listTests(), last: lastRun() });
    }
    const testMatch = url.pathname.match(/^\/api\/tests\/([^/]+)$/);
    if (req.method === 'GET' && testMatch) {
      const file = testPath(decodeURIComponent(testMatch[1]));
      if (!file) return send(res, 404, { error: 'No such test file.' });
      return send(res, 200, { scenario: readScenario(file), markdown: fs.readFileSync(file, 'utf8') });
    }
    if (req.method === 'POST' && url.pathname === '/api/run') {
      if (activeJob && !activeJob.done) return send(res, 409, { error: 'Another run is in progress.', job: activeJob.id });
      const body = await readJson(req);
      const file = testPath(body.file || '');
      if (!file) return send(res, 404, { error: 'Approve the scenario first; only saved test files can run.' });
      const job = createJob('run');
      runScenario(file, { target: body.target || undefined, headless: !!body.headless, onEvent: (ev) => push(job, ev) })
        .catch((e) => push(job, { type: 'error', text: e.message }))
        .finally(() => end(job));
      return send(res, 200, { job: job.id });
    }
    if (req.method === 'POST' && url.pathname === '/api/agent') {
      if (!env.claude) return send(res, 400, { error: 'The claude CLI is not installed; hand ONCE-UPON-A-FAIL-RESULT.md to your agent instead.' });
      if (activeJob && !activeJob.done) return send(res, 409, { error: 'Another job is in progress.', job: activeJob.id });
      const result = lastRun();
      if (!result || result.outcome !== 'reproduced') return send(res, 400, { error: 'Hand off to the agent after a run that reproduced the bug.' });
      const job = createJob('agent');
      startAgent(job, result);
      return send(res, 200, { job: job.id, prompt: agentPrompt(result) });
    }
    if (req.method === 'GET' && url.pathname === '/api/feedback') {
      const md = fs.existsSync(RESULT_MD) ? fs.readFileSync(RESULT_MD, 'utf8') : '';
      return send(res, 200, { path: path.relative(WORKSPACE, RESULT_MD), markdown: md, prompt: lastRun() ? agentPrompt(lastRun()) : '' });
    }
    const evMatch = url.pathname.match(/^\/api\/jobs\/([\w-]+)\/events$/);
    if (req.method === 'GET' && evMatch) {
      const job = jobs.get(evMatch[1]);
      if (!job) return send(res, 404, { error: 'unknown job' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      for (const ev of job.events) res.write(`data: ${JSON.stringify(ev)}\n\n`);
      if (job.done) return res.end();
      job.listeners.add(res);
      req.on('close', () => job.listeners.delete(res));
      return;
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

server.listen(PORT, () => {
  console.log(`listening on port ${PORT}`);
  console.log(`  kane-cli: ${env.kane || 'NOT FOUND'} · claude: ${env.claude || 'not found (template generator)'}`);
});
