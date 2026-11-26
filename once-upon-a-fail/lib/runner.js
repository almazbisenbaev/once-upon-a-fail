// Runs an approved *_test.md with Kane CLI and turns the outcome into evidence a
// coding agent can act on. Outcomes:
//   passed       every step passed, including the check
//   reproduced   a Check: step failed, so the app showed the reported behavior
//   inconclusive an action step failed before the check could run
//   interrupted  the run never judged the app (unreachable target, setup failed,
//                Kane error, timeout)
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { readScenario, problems } = require('./scenario');

const WORKSPACE = path.resolve(__dirname, '..', '..');
const STATE_DIR = path.join(WORKSPACE, '.once-upon-a-fail');
const RESULT_MD = path.join(WORKSPACE, 'ONCE-UPON-A-FAIL-RESULT.md');
const KANE = process.env.KANE_CLI || 'kane-cli';

function rel(p) {
  return path.relative(WORKSPACE, p) || '.';
}

// A target may be an origin ("http://staging:4100") or a full start URL.
function resolveStartUrl(fileUrl, target) {
  if (!target) return fileUrl;
  const t = new URL(target);
  if (t.pathname !== '/' || t.search) return t.toString();
  const f = new URL(fileUrl);
  return new URL(f.pathname + f.search, t.origin).toString();
}

async function reachable(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return { ok: r.status < 500, status: r.status };
  } catch (e) {
    return { ok: false, error: e.cause?.code || e.message };
  }
}

async function restoreStartingState(startUrl, setup) {
  if (!setup) return { skipped: true };
  const url = new URL(setup.path, startUrl).toString();
  try {
    const r = await fetch(url, { method: setup.method, signal: AbortSignal.timeout(5000) });
    return { ok: r.ok, status: r.status, url };
  } catch (e) {
    return { ok: false, error: e.cause?.code || e.message, url };
  }
}

// Values Kane read while judging an assertion, e.g. the title field after reload.
function observationsFrom(runEnd) {
  const memory = runEnd?.context?.memory || {};
  return Object.values(memory)
    .filter((m) => m && 'extracted_value' in m)
    .map((m) => ({
      what: m.human_description || m.query,
      condition: m.condition,
      expected: m.expected_value,
      observed: m.extracted_value,
      verdict: /->\s*FAIL\s*$/.test(m.reasoning || '') ? 'fail' : 'pass',
    }));
}

function classify(scenario, steps, exitCode, done, stderrTail) {
  if (exitCode === 2 || exitCode === 3 || !done) {
    return {
      outcome: 'interrupted',
      headline: exitCode === 3 ? 'Kane run was cancelled or timed out' : 'Kane could not complete the run',
      detail: stderrTail.trim().split('\n').slice(-6).join('\n'),
    };
  }
  if (done.overall_status === 'passed') {
    return { outcome: 'passed', headline: 'All steps passed, including the check on the expected result' };
  }
  const failed = steps.find((s) => s.status === 'failed');
  if (!failed) {
    return { outcome: 'interrupted', headline: `Kane reported "${done.overall_status}" without a failed step` };
  }
  if (failed.kind === 'check') {
    return { outcome: 'reproduced', headline: `The check "${failed.title}" failed: the app showed the reported behavior` };
  }
  return {
    outcome: 'inconclusive',
    headline: `Step "${failed.title}" failed before the check ran, so the reported behavior was not tested`,
  };
}

function runScenario(file, { target, headless = false, timeoutSec = 900, onEvent = () => {} } = {}) {
  return (async () => {
    const scenario = readScenario(file);
    const startUrl = resolveStartUrl(scenario.url, target);
    const result = {
      scenarioFile: rel(file),
      scenario: { name: scenario.name, expected: scenario.expected, bugEvidence: scenario.bugEvidence, startingState: scenario.startingState, setup: scenario.setup },
      startUrl,
      startedAt: new Date().toISOString(),
      steps: scenario.steps.map((s, i) => ({ index: i + 1, title: s.title, heading: s.heading, kind: s.kind, text: s.text, status: 'pending' })),
    };
    const emit = (type, data = {}) => onEvent({ type, ...data });
    const finish = (verdict) => {
      Object.assign(result, verdict, { finishedAt: new Date().toISOString() });
      writeFeedback(result);
      emit('result', { result });
      return result;
    };

    const issues = problems(scenario);
    if (issues.length) return finish({ outcome: 'interrupted', headline: 'The scenario file is incomplete', detail: issues.join('\n') });

    emit('phase', { text: `Checking ${startUrl} is reachable` });
    const reach = await reachable(startUrl);
    if (!reach.ok) {
      return finish({
        outcome: 'interrupted',
        headline: `The app under test is unreachable at ${startUrl}`,
        detail: reach.error ? `Connection failed: ${reach.error}` : `HTTP ${reach.status}`,
      });
    }

    emit('phase', { text: scenario.setup ? `Restoring starting state: ${scenario.setup.method} ${scenario.setup.path}` : 'No setup request in this scenario' });
    const setup = await restoreStartingState(startUrl, scenario.setup);
    result.setupResult = setup;
    if (!setup.skipped && !setup.ok) {
      return finish({
        outcome: 'interrupted',
        headline: 'Could not restore the starting state',
        detail: `${scenario.setup.method} ${setup.url} -> ${setup.error || `HTTP ${setup.status}`}`,
      });
    }

    const args = ['testmd', 'run', file, '--agent', '--timeout', String(timeoutSec)];
    if (headless) args.push('--headless');
    if (startUrl !== scenario.url) args.push('--override-start-url', startUrl);
    result.command = `${KANE} ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`;
    emit('phase', { text: `Running ${result.command}` });

    const child = spawn(KANE, args, { cwd: WORKSPACE, stdio: ['ignore', 'pipe', 'pipe'] });
    let buffer = '';
    let stderr = '';
    let done = null;
    let current = null;
    const runEnds = {};

    const handle = (ev) => {
      if (ev.type === 'test_md_step_start') {
        current = result.steps[ev.step_index - 1];
        if (current) current.status = 'running';
        emit('step', { step: current });
      } else if (ev.type === 'step_event' && ev.event === 'action' && current) {
        emit('action', { stepIndex: current.index, text: ev.detail, success: ev.success });
      } else if (ev.type === 'run_end' && current) {
        runEnds[current.index] = ev;
        current.kaneSummary = ev.one_liner || ev.summary;
        current.kaneReason = ev.reason;
        current.observations = observationsFrom(ev);
      } else if (ev.type === 'test_md_step_end') {
        const step = result.steps[ev.step_index - 1];
        if (step) {
          step.status = ev.status;
          step.durationS = ev.duration_s;
          emit('step', { step });
        }
      } else if (ev.type === 'test_md_done') {
        done = ev;
        result.shareUrl = ev.share_url;
        result.kaneSession = ev.session_id;
      }
    };

    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        try { handle(JSON.parse(line)); } catch { /* non-JSON noise */ }
      }
    });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-8000); });

    const exitCode = await new Promise((resolve) => {
      child.on('error', (e) => { stderr += `\n${e.message}`; resolve(2); });
      child.on('close', (code) => resolve(code ?? 3));
    });
    result.kaneExitCode = exitCode;
    for (const s of result.steps) if (s.status === 'pending' || s.status === 'running') s.status = done ? 'skipped' : 'not run';
    const resultMd = path.join(path.dirname(file), `output-${path.basename(file, '_test.md')}`, 'Result.md');
    if (fs.existsSync(resultMd)) result.kaneResultFile = rel(resultMd);

    const verdict = classify(scenario, result.steps, exitCode, done, stderr);
    const failed = result.steps.find((s) => s.status === 'failed');
    if (failed) {
      verdict.failedStep = failed;
      const failing = (failed.observations || []).filter((o) => o.verdict === 'fail');
      verdict.observed = failing.length ? failing : failed.observations || [];
      verdict.kaneReason = runEnds[failed.index]?.reason;
    }
    return finish(verdict);
  })();
}

function quote(v) {
  return typeof v === 'string' ? `"${v}"` : JSON.stringify(v);
}

function feedbackMarkdown(r) {
  const rerun = `node once-upon-a-fail/bin/once-upon-a-fail.js run ${r.scenarioFile}`;
  const lines = [
    '# Once Upon a Fail result',
    '',
    `**Outcome: ${r.outcome.toUpperCase()}**: ${r.headline}`,
    '',
    `- Scenario file: \`${r.scenarioFile}\` (approved test; do not edit it to make it pass)`,
    `- Target: ${r.startUrl}`,
    `- Finished: ${r.finishedAt}`,
  ];
  if (r.kaneResultFile) lines.push(`- Kane report: \`${r.kaneResultFile}\``);
  if (r.shareUrl) lines.push(`- Kane session: ${r.shareUrl}`);
  lines.push('', '## What the test expects', '', `- Starting state: ${r.scenario.startingState || '—'}`, `- Expected result: ${r.scenario.expected}`, `- Evidence of the bug: ${r.scenario.bugEvidence || '—'}`);

  lines.push('', '## Steps', '');
  for (const s of r.steps) lines.push(`${s.index}. [${s.status}] ${s.kind === 'check' ? 'Check: ' : ''}${s.title}: ${s.text.replace(/\n+/g, ' ')}`);

  if (r.failedStep) {
    lines.push('', '## Failed step', '', `Step ${r.failedStep.index}, "${r.failedStep.title}" (${r.failedStep.kind})`, '', `> ${r.failedStep.text.replace(/\n+/g, ' ')}`, '');
    if (r.kaneReason) lines.push(`Kane's reason: ${r.kaneReason}`, '');
    for (const o of r.observed || []) {
      lines.push(`- ${o.what || 'Value'}: expected ${quote(o.expected)}, **observed ${quote(o.observed)}**`);
    }
  }
  if (r.detail) lines.push('', '## Details', '', '```', r.detail, '```');

  lines.push('', '## Next step for the coding agent', '');
  if (r.outcome === 'reproduced') {
    lines.push(
      'The app shows the reported bug. Find the cause in the app source and fix it, so that the',
      'expected result holds. Do not change the scenario file or the fixtures to make the check pass.',
      `Then rerun the same approved test: \`${rerun}\``,
    );
  } else if (r.outcome === 'passed') {
    lines.push('The expected result holds under the approved steps. If this follows a fix, the repair is verified.');
  } else if (r.outcome === 'inconclusive') {
    lines.push('An action failed before the check, so this run says nothing about the bug. Check that the steps', 'match the app (and that the starting state was restored), then rerun.');
  } else {
    lines.push('The run was interrupted and did not judge the app. Fix the environment (start the app,', `check the URL or setup endpoint), then rerun: \`${rerun}\``);
  }
  return lines.join('\n') + '\n';
}

function writeFeedback(result) {
  fs.mkdirSync(path.join(STATE_DIR, 'runs'), { recursive: true });
  const json = JSON.stringify(result, null, 2);
  fs.writeFileSync(path.join(STATE_DIR, 'last-run.json'), json);
  const stamp = result.startedAt.replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(STATE_DIR, 'runs', `${stamp}-${path.basename(result.scenarioFile, '_test.md')}.json`), json);
  fs.writeFileSync(RESULT_MD, feedbackMarkdown(result));
}

function lastRun() {
  try {
    return JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'last-run.json'), 'utf8'));
  } catch {
    return null;
  }
}

module.exports = { runScenario, lastRun, resolveStartUrl, WORKSPACE, RESULT_MD };
