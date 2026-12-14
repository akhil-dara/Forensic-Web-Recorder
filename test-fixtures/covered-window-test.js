'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A recorder window that is covered. Chromium on Windows reports the pages of a window that another window covers, or that
// sits behind a locked screen, as hidden, and slows their timers (to about one call a second) and frames, so what a page did in a
// recording depended on whether the analyst's window was covered. The recorder now starts Chromium with
// disable-backgrounding-occluded-windows and journals that in its capture policy. The page here samples document.visibilityState
// and counts the calls of a 100 ms timer for 3 s, then sends what it saw. Expected: visible throughout and about 30 calls; the
// capture policy says pages stay visible; the case report states it.
// This tells the change apart only while the window is covered during the run (as on the test machine from 2026-12-05 21:14 UTC,
// when the same page saw hidden and about 3 calls without the switch); in a window nothing covers, both pass. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const PAGE = `<!doctype html><html><body><p>visibility</p><script>
window.addEventListener('load', function () { setTimeout(function () { var ticks = 0, states = {}; var t0 = Date.now();
  var g = setInterval(function () { ticks++; states[document.visibilityState] = (states[document.visibilityState] || 0) + 1; if (Date.now() - t0 >= 3000) { clearInterval(g); fetch('/hit/vis', { method: 'POST', body: JSON.stringify({ ticks: ticks, states: states, ms: Date.now() - t0 }) }); } }, 100); }, 500); });
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = new Map();
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url, Buffer.concat(b).toString()); s.end('ok'); }); return; }
      s.end('');
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'covered-window', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '6000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  const seen = JSON.parse(hits.get('/hit/vis') || '{}');
  assert.deepEqual(Object.keys(seen.states || {}), ['visible'], 'the page was visible while its timer ran: ' + JSON.stringify(seen));
  assert.ok(seen.ticks >= 20, 'its 100 ms timer was not slowed: ' + JSON.stringify(seen));
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const pol = ev.find((e) => e.type === 'capture-policy'); assert.ok(pol && pol.covered_window === 'pages stay visible' && /disable-backgrounding-occluded-windows/.test(pol.covered_window_note), 'the capture policy says so: ' + JSON.stringify(pol && [pol.covered_window, pol.covered_window_note]));
  const report = fs.readFileSync(path.join(dir, 'report.html'), 'utf8'); assert.ok(/Window covered/.test(report) && /pages stay visible when the recorder window is covered or the screen locks/.test(report), 'the report states it');
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'a covered recorder window: pages stay visible', ticks: seen.ticks, states: seen.states }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
