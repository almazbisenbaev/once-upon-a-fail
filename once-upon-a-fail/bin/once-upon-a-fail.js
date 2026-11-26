#!/usr/bin/env node
// Once Upon a Fail CLI: rerun a saved regression test directly from its file.
//   node once-upon-a-fail/bin/once-upon-a-fail.js run <file_test.md> [--target <url>] [--headless]
//   node once-upon-a-fail/bin/once-upon-a-fail.js list
const fs = require('fs');
const path = require('path');
const { runScenario, WORKSPACE, RESULT_MD } = require('../lib/runner');
const { readScenario } = require('../lib/scenario');

const TESTS_DIR = path.join(WORKSPACE, 'tests', 'regressions');
const EXIT = { passed: 0, reproduced: 1, inconclusive: 1, interrupted: 2 };

function usage() {
  console.log('usage: once-upon-a-fail run <file_test.md> [--target <url>] [--headless]\n       once-upon-a-fail list');
  process.exit(2);
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'list') {
  const files = fs.existsSync(TESTS_DIR) ? fs.readdirSync(TESTS_DIR).filter((f) => f.endsWith('_test.md')) : [];
  for (const f of files) {
    const s = readScenario(path.join(TESTS_DIR, f));
    console.log(`${path.relative(process.cwd(), path.join(TESTS_DIR, f))}\n  ${s.name}: expects ${s.expected}`);
  }
} else if (cmd === 'run') {
  const opts = { headless: rest.includes('--headless') };
  const t = rest.indexOf('--target');
  if (t !== -1) opts.target = rest[t + 1];
  const file = rest.find((a, i) => !a.startsWith('--') && rest[i - 1] !== '--target');
  if (!file) usage();
  opts.onEvent = (ev) => {
    if (ev.type === 'phase') console.log(`· ${ev.text}`);
    if (ev.type === 'step' && ev.step && ev.step.status !== 'running') {
      const mark = { passed: '✓', failed: '✗' }[ev.step.status] || '·';
      console.log(`${mark} ${ev.step.kind === 'check' ? 'Check: ' : ''}${ev.step.title} (${ev.step.status})`);
    }
  };
  runScenario(path.resolve(file), opts).then((r) => {
    console.log(`\n${r.outcome.toUpperCase()}: ${r.headline}`);
    for (const o of r.observed || []) console.log(`  expected ${JSON.stringify(o.expected)}, observed ${JSON.stringify(o.observed)}`);
    if (r.detail) console.log(r.detail);
    console.log(`\nEvidence for the coding agent: ${path.relative(process.cwd(), RESULT_MD)}`);
    process.exit(EXIT[r.outcome] ?? 2);
  });
} else {
  usage();
}
