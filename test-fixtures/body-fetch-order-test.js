'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Response bodies are fetched outside the ordered event chain. The DevTools events of a tab are handled one after another,
// and a finished request used to wait there for its body to be fetched (a command to the browser and back, the body as base64), so
// every later event of the tab waited behind it: on real pages requests were journaled a median 6 s after they were sent while the
// recorder's own thread was idle more than half the time, and bodies asked for that late were often gone.
// A body is handed over by the renderer that loaded it, so it comes slowly from a frame whose script keeps its thread busy, as ad
// frames do. The page here (127.0.0.1) sends a small "tick" request every 100 ms and holds a frame of another site (localhost, so
// another process) that fetches 600 responses of 150 KB each in two bursts and keeps its own thread busy three quarters of the time.
// Expected: the page's ticks are journaled soon after they were sent (at most 1.5 s; with the bodies fetched inside the chain this
// page gave a median 1.7 s and up to 3.3 s), whatever the frame's bodies are doing; nearly
// every large body is captured; each body is journaled after its request's network-complete; the case verifies. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const BIG = 'A line of a large response body. '.repeat(4600); // about 150 KB
const PAGE = `<!doctype html><html><body><h1>Busy page</h1><iframe id="ad" width="300" height="100"></iframe>
<script>
document.getElementById('ad').src = location.protocol + '//localhost:' + location.port + '/frame';
var n = 0; var until = Date.now() + 10000;
setInterval(function () { if (Date.now() > until) return; n += 1; fetch('/tick?n=' + n).catch(function () {}); }, 100);
</script></body></html>`;
const FRAME = `<!doctype html><html><body><p>frame</p>
<script>
var b = 0; var until = Date.now() + 10000;
function burst(count) { for (var i = 0; i < count; i++) { b += 1; fetch('/big?i=' + b).then(function (r) { return r.text(); }).catch(function () {}); } }
setTimeout(function () { burst(300); }, 1500); setTimeout(function () { burst(300); }, 5000); /* as a page does when it loads: hundreds of responses within a second or two */
setInterval(function () { if (Date.now() > until) return; var t = Date.now() + 150; while (Date.now() < t) { /* the frame's thread is busy */ } }, 200);
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((q, s) => { if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); } if (q.url === '/frame') { s.setHeader('content-type', 'text/html'); return s.end(FRAME); } if (q.url.startsWith('/big')) { s.setHeader('content-type', 'text/plain'); return s.end(BIG); } s.setHeader('content-type', 'text/plain'); s.end('ok'); });
    srv.listen(0, () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'body-fetch-order', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '13000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; }); const timer = setTimeout(() => child.kill(), 280000);
      child.on('exit', (code) => { clearTimeout(timer); srv.close(); resolve({ code, log }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const r = await run(); assert.equal(r.code, 0, r.log.slice(-1500)); const m = r.log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  const ticks = ev.filter((e) => e.type === 'network-request' && String(e.url || '').includes('/tick?') && e.wall_time); const lag = ticks.map((e) => Math.round(Date.parse(e.timestamp_utc) - e.wall_time * 1000)).sort((a, b) => a - b);
  assert.ok(ticks.length >= 60, 'the page sent its ticks: ' + ticks.length); assert.ok(ev.some((e) => e.type === 'related-target-attached' && e.target_type === 'iframe'), 'the frame of the other site is a target of its own');
  const big = ev.filter((e) => e.type === 'network-request' && String(e.url || '').includes('/big?')); const bigIds = new Set(big.map((e) => e.request_id)); assert.ok(big.length >= 550, 'and its large requests: ' + big.length);
  const captured = ev.filter((e) => e.type === 'response-body-captured' && bigIds.has(e.request_id)); const unavailable = ev.filter((e) => e.type === 'response-body-unavailable' && bigIds.has(e.request_id));
  const median = lag[Math.floor(lag.length / 2)]; const worst = lag[lag.length - 1];
  assert.ok(worst <= 1500, 'a request is journaled soon after it was sent, whatever bodies are being fetched: the ticks were journaled a median ' + median + ' ms and at most ' + worst + ' ms after they were sent');
  assert.ok(captured.length >= big.length * 0.95, 'nearly every large body is captured: ' + captured.length + ' of ' + big.length + ' (' + unavailable.length + ' unavailable)');
  assert.ok(captured.every((e) => e.byte_length === Buffer.byteLength(BIG)), 'whole');
  // each body after its request's network-complete, and no body journaled twice
  const completeAt = new Map(); ev.forEach((e, i) => { if (e.type === 'network-complete') completeAt.set(e.request_id, i); }); const seen = new Set();
  ev.forEach((e, i) => { if (e.type !== 'response-body-captured' || !bigIds.has(e.request_id)) return; assert.ok(completeAt.has(e.request_id) && completeAt.get(e.request_id) < i, 'a body is journaled after its request completed'); assert.ok(!seen.has(e.request_id), 'once'); seen.add(e.request_id); });
  console.log(JSON.stringify({ ok: true, test: 'response bodies fetched outside the ordered event chain', ticks: ticks.length, tick_lag_ms: { median, worst }, large_requests: big.length, bodies_captured: captured.length, bodies_unavailable: unavailable.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
