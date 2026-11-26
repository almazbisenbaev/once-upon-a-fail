// Starts the sample draft editor (port 4100, restarts on code changes) and Once Upon a Fail (port 4200),
// then prints the one URL to open. The editor is reached from inside Once Upon a Fail.
const { spawn } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');
const EDITOR_PORT = process.env.EDITOR_PORT || 4100;
const ONCE_UPON_A_FAIL_PORT = process.env.ONCE_UPON_A_FAIL_PORT || 4200;
const env = { ...process.env, EDITOR_PORT, ONCE_UPON_A_FAIL_PORT };

const procs = [
  ['editor', ['--watch-path=draft-editor/store.js', '--watch-path=draft-editor/server.js', 'draft-editor/server.js']],
  ['once-upon-a-fail', ['once-upon-a-fail/server.js']],
].map(([name, args]) => {
  const p = spawn(process.execPath, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const tag = (d) => String(d).trimEnd().split('\n').map((l) => `  [${name}] ${l}`).join('\n');
  p.stdout.on('data', (d) => console.log(tag(d)));
  p.stderr.on('data', (d) => console.error(tag(d)));
  return p;
});

async function up(url) {
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(500) })).ok) return true;
    } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

(async () => {
  const [editor, tool] = await Promise.all([
    up(`http://localhost:${EDITOR_PORT}/health`),
    up(`http://localhost:${ONCE_UPON_A_FAIL_PORT}/api/env`),
  ]);
  if (!tool) return console.error('\nOnce Upon a Fail did not start. See the log above.');
  console.log(`\n  Open Once Upon a Fail at http://localhost:${ONCE_UPON_A_FAIL_PORT}\n`);
  if (!editor) console.log(`  (the sample editor did not start on port ${EDITOR_PORT}; "Try the demo" needs it)\n`);
})();

const stop = () => { for (const p of procs) p.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
