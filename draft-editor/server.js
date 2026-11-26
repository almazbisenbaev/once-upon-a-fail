// Tiny draft editor used as the demo app under test.
const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('./store');

const PORT = Number(process.env.EDITOR_PORT || 4100);
const INDEX = path.join(__dirname, 'public', 'index.html');

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const draftApi = url.pathname.match(/^\/api\/drafts\/([\w-]+)$/);

  if (req.method === 'GET' && (url.pathname === '/' )) {
    res.writeHead(302, { Location: '/drafts/1' });
    return res.end();
  }
  if (req.method === 'GET' && /^\/drafts\/[\w-]+$/.test(url.pathname)) {
    return send(res, 200, fs.readFileSync(INDEX, 'utf8'), 'text/html; charset=utf-8');
  }
  if (draftApi && req.method === 'GET') {
    const draft = store.getDraft(draftApi[1]);
    return draft ? send(res, 200, draft) : send(res, 404, { error: 'not found' });
  }
  if (draftApi && req.method === 'PUT') {
    try {
      const draft = store.updateDraft(draftApi[1], await readJson(req));
      return draft ? send(res, 200, draft) : send(res, 404, { error: 'not found' });
    } catch {
      return send(res, 400, { error: 'invalid JSON' });
    }
  }

  // Test fixtures: lets a regression test restore a known starting state.
  if (req.method === 'GET' && url.pathname === '/__fixtures') {
    return send(res, 200, {
      fixtures: [{
        name: 'drafts',
        reset: 'POST /__fixtures/reset',
        description: 'A demo draft (id 1, at /drafts/1) exists with the title "Monday notes".',
      }],
    });
  }
  if (req.method === 'POST' && url.pathname === '/__fixtures/reset') {
    store.resetToFixture();
    return send(res, 200, { ok: true, restored: 'drafts' });
  }
  if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true });

  send(res, 404, { error: 'not found' });
});

server.listen(PORT, () => console.log(`sample draft editor listening on port ${PORT}`));
