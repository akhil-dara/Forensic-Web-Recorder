'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A typed password that leaves through workers: a dedicated worker (fetch POST and a WebSocket frame), a SharedWorker (fetch POST:
// DevTools does not attach to it, so it is journaled from the session network layer and its tab named from the SharedWorker the
// page created) and a service worker (fetch POST). Each is journaled and found, and no finding holds the value. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const { WebSocketServer } = require('ws');
const hits = []; const frames = [];
const PAGE = `<!doctype html><html><body><input type="password" id="pw" autocomplete="current-password">
<script>
var dw = new Worker('/dw.js'); var sw2 = null; try { sw2 = new SharedWorker('/shw.js'); sw2.port.start(); } catch (e) {}
var reg = null; navigator.serviceWorker && navigator.serviceWorker.register('/sw.js').then(function (r) { reg = r; return navigator.serviceWorker.ready; });
var t = setInterval(function () { var v = document.getElementById('pw').value; if (v.length >= 20) { clearInterval(t);
  dw.postMessage(v); if (sw2) sw2.port.postMessage(v);
  navigator.serviceWorker && navigator.serviceWorker.ready.then(function (r) { r.active && r.active.postMessage(v); });
} }, 200);
</script></body></html>`;
const DW = `onmessage = function (e) { fetch('/hit/dw-fetch', { method: 'POST', body: 'k=' + encodeURIComponent(e.data) }); var ws = new WebSocket('ws://' + location.host + '/ws'); ws.onopen = function () { ws.send('k=' + e.data); }; };`;
const SHW = `onconnect = function (c) { var p = c.ports[0]; p.onmessage = function (e) { fetch('/hit/shw-fetch', { method: 'POST', body: 'k=' + encodeURIComponent(e.data) }); var ws = new WebSocket('ws://' + location.host + '/ws?from=shw'); ws.onopen = function () { ws.send('shw k=' + e.data); }; }; p.start(); };`;
const SW = `self.addEventListener('install', function () { self.skipWaiting(); }); self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); }); self.addEventListener('message', function (e) { fetch('/hit/sw-fetch', { method: 'POST', body: 'k=' + encodeURIComponent(e.data) }); });`;
const srv = http.createServer((q, s) => {
  const js = (b) => { s.setHeader('content-type', 'application/javascript'); s.end(b); };
  if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
  if (q.url === '/dw.js') return js(DW); if (q.url === '/shw.js') return js(SHW); if (q.url === '/sw.js') return js(SW);
  if (q.url.startsWith('/hit/')) { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { hits.push(q.url + ' ' + (b.includes('q7k2') ? 'carries value' : 'no value')); s.end('ok'); }); return; }
  s.end('');
});
const wss = new WebSocketServer({ server: srv, path: '/ws' }); wss.on('connection', (c) => c.on('message', (m) => frames.push((String(m).startsWith('shw') ? 'shared worker ' : 'dedicated worker ') + (String(m).includes('q7k2') ? 'frame carries value' : 'frame'))));
srv.listen(0, '127.0.0.1', () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'worker-exfil-test', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '8000', FWR_LURE_TYPE: 'fwr.test.q7k2@example.invalid', FWR_LURE_TYPE_FIELD: 'password' };
  const root = path.join(__dirname, '..'); const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  child.on('exit', (code) => {
    srv.close(); wss.close(); 
    const m = log.match(/"case_id":"(CASE-[^"]+)"/); const out = { exit: code, case: m && m[1], server: hits, ws_frames: frames, journal: [] };
    if (m) { const ev = zlib.gunzipSync(fs.readFileSync(path.join(root, 'test-artifacts', 'live-cases', m[1], 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      out.journal = ev.filter((e) => /\/hit\/|\/ws$/.test(e.url || '') || e.type === 'websocket-frame-sent').map((e) => [e.type, e.source_id, e.target_type || '', e.tab_id, String(e.url || '').replace(/^\w+:\/\/[^/]+/, ''), e.type === 'websocket-frame-sent' ? (String(e.payload || '').includes('q7k2') ? 'payload has value' : 'payload') : ''].join(' '));
      out.findings = ev.filter((e) => /-sent$/.test(e.type) && e.type !== 'websocket-frame-sent').map((e) => e.type + ' ' + e.where + ' ref=' + ((ev.find((x) => x.event_id === e.ref_event_id) || {}).url || '').replace(/^\w+:\/\/[^/]+/, ''));
      out.targets = [...new Set(ev.filter((e) => /related-target|target-attached|worker/.test(e.type)).map((e) => e.type + ':' + (e.target_type || e.related_type || '')))]; }
    (async () => { try { assert.equal(code, 0, log.slice(-1500)); assert.ok(m, 'a case was written');
      assert.deepEqual(hits.slice().sort(), ['/hit/dw-fetch carries value', '/hit/shw-fetch carries value', '/hit/sw-fetch carries value'], 'the server got all three requests'); assert.deepEqual(frames.slice().sort(), ['dedicated worker frame carries value', 'shared worker frame carries value']);
      for (const p of ['/hit/dw-fetch', '/hit/shw-fetch', '/hit/sw-fetch', '/ws']) assert.ok(out.findings.some((f) => f.endsWith('ref=' + p)), 'found in ' + p + ': ' + JSON.stringify(out.findings));
      const shw = out.journal.find((x) => /^network-request .*\/hit\/shw-fetch/.test(x)); assert.ok(shw && / session\.webrequest /.test(shw) && / TAB-/.test(shw), 'the SharedWorker request is journaled from the network layer with its tab: ' + JSON.stringify(out.journal));
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const lines = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10));
      assert.ok(!lines.filter((l) => /typed-secret-sent/.test(l)).some((l) => l.includes('q7k2')), 'no finding holds the value');
      /* the SharedWorker's WebSocket reaches neither DevTools nor the network layer: the finish names it from the NetLog, and the model says so */
      const evs = lines.filter(Boolean).map(JSON.parse); const nw = evs.find((e) => e.type === 'netlog-websockets-not-journaled'); assert.ok(nw && nw.urls.some((u) => u.url.endsWith('/ws?from=shw')) && !nw.urls.some((u) => u.url.endsWith('/ws')), 'the SharedWorker WebSocket is listed from the NetLog, the journaled one is not: ' + JSON.stringify(nw && nw.urls));
      const M = require('../lib/case-model'); const obs = M.deriveObservations(M.buildCaseModel({ manifest: { case_id: m[1] }, events: evs, artifacts: [] }), evs); assert.ok(obs.some((o) => o.id === 'websocket-outside-devtools' && /SharedWorker/.test(o.detail)), 'the model reports it');
      const v = await verifyCase(dir); assert.equal(v.valid, true); if (!process.env.FWR_KEEP_LIVE_CASE) for (const p of [dir, dir + ".webcase.zip", dir + ".webcase.zip.sha256"]) fs.rmSync(p, { recursive: true, force: true }); // the case and its package
      console.log(JSON.stringify({ ok: true, test: 'typed text leaving through workers', findings: out.findings.length })); } catch (e) { console.error(e); process.exitCode = 1; } })();
  });
});
