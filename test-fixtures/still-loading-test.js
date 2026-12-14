'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A page that never stops loading (an image whose response never ends). Electron holds webContents.executeJavaScript until a page
// stops loading, so such a page used to get no DOM snapshot at all. It now gets one while still loading and one at finish, read
// through DevTools (DOM.getOuterHTML), each saying so, with the page's own markup. The case verifies. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const MARK = 'fwr-still-loading-marker-7Q2';
const hanging = new Set();
const srv = http.createServer((q, s) => {
  if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(`<!doctype html><html><body><h1 id="m">${MARK}</h1><img src="/hang.gif" alt=""></body></html>`); }
  if (q.url === '/hang.gif') { s.writeHead(200, { 'content-type': 'image/gif' }); s.write(Buffer.from('GIF89a')); hanging.add(s); return; } // never ended
  s.end('');
});
srv.listen(0, '127.0.0.1', () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'still-loading-test', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '1000', FWR_LURE_LOAD_MS: '14000' };
  const root = path.join(__dirname, '..'); const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  child.on('exit', (code) => {
    for (const s of hanging) { try { s.destroy(); } catch (_) { /* gone */ } } srv.close();
    (async () => { let dir = null; try {
      assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
      assert.ok(!ev.some((e) => e.type === 'page-load-stop' && /127[.]0[.]0[.]1/.test(e.page_url || e.url || '')), 'the page never stopped loading');
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); const doms = (manifest.artifacts || []).filter((a) => a.kind === 'dom');
      const read = doms.map((a) => ({ reason: a.reason, via: a.read_via, html: fs.readFileSync(path.join(dir, a.path), 'utf8') }));
      assert.ok(read.some((d) => d.reason === 'still-loading' && /^devtools-dom/.test(d.via || '') && d.html.includes(MARK)), 'a snapshot while still loading, through DevTools: ' + JSON.stringify(read.map((d) => [d.reason, d.via, d.html.length])));
      assert.ok(read.some((d) => d.reason === 'finish' && /^devtools-dom/.test(d.via || '') && d.html.includes(MARK)), 'the finish snapshot, through DevTools');
      assert.ok(!ev.some((e) => e.type === 'dom-snapshot-unavailable'), 'no snapshot was left unanswered');
      const v = await verifyCase(dir); assert.equal(v.valid, true);
      console.log(JSON.stringify({ ok: true, test: 'DOM snapshots of a page that never stops loading', snapshots: read.map((d) => d.reason + ':' + d.via) }));
    } catch (e) { console.error(e); process.exitCode = 1; } finally { if (dir && !process.env.FWR_KEEP_LIVE_CASE) for (const p of [dir, dir + '.webcase.zip', dir + '.webcase.zip.sha256']) fs.rmSync(p, { recursive: true, force: true }); } })();
  });
});
