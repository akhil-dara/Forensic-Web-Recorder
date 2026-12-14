'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// What a page sends as it is left at finish has a DevTools record. In a recording of 10 Dec 2026 a page-performance beacon
// sent when the page was left at Finish was in the case only from the session's network layer, told as "1 request with no DevTools
// record" (no request headers, no initiator). The cause, found by leaving one page six ways with every DevTools message logged: the
// browser gives each navigation a new frame, and the DevTools session stops receiving network events from the old document before
// its pagehide handlers run. With the frame reused across a navigation that stays in the process (to about:blank, as at finish, or
// to a page of the same site) DevTools reports those requests.
// Page (loopback, made up): sends a beacon and a keepalive fetch from pagehide, to its own host. Nothing is clicked; the recorder
// leaves the page at finish.
// Expected: both requests are journaled from DevTools (cdp.network) with their bodies, none of them from the network layer alone, no
// "request with no DevTools record" finding, the capture policy says how frames are kept, and the case verifies. Loopback only.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const hits = [];
const PAGE = '<!doctype html><html><head><title>A page that reports as it is left</title></head><body><p>Nothing to do here.</p><script>addEventListener("pagehide", function () { navigator.sendBeacon("/hit/beacon", "left-by-beacon"); fetch("/hit/keepalive", { method: "POST", body: "left-by-keepalive", keepalive: true }); });</script></body></html>';
const srv = http.createServer((q, s) => { if (q.url.startsWith('/hit/')) { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { hits.push(q.url + ' ' + b); s.end('ok'); }); return; } s.setHeader('content-type', 'text/html'); s.end(PAGE); });
srv.listen(0, () => {
  const base = 'http://127.0.0.1:' + srv.address().port;
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'leave-devtools', url: base + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_DOWNLOADS: 'block', FWR_LURE_LOAD_MS: '4000' }; delete env.FWR_LURE_STEPS; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      assert.ok(hits.some((h) => h === '/hit/beacon left-by-beacon') && hits.some((h) => h === '/hit/keepalive left-by-keepalive'), 'the page sent both as it was left: ' + JSON.stringify(hits));
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      const reqs = ev.filter((e) => e.type === 'network-request' && /\/hit\//.test(e.url || '')); const by = (p) => reqs.filter((e) => e.url.endsWith(p)).map((e) => e.source_id);
      assert.ok(by('/hit/beacon').includes('cdp.network') && by('/hit/keepalive').includes('cdp.network'), 'both requests have a DevTools record: ' + JSON.stringify(reqs.map((e) => [e.url.replace(base, ''), e.source_id])));
      assert.ok(!reqs.some((e) => e.source_id === 'session.webrequest' && e._twin_of === undefined && !reqs.some((d) => d.source_id === 'cdp.network' && d.url === e.url)), 'none of them is known from the network layer alone');
      const beacon = reqs.find((e) => e.url.endsWith('/hit/beacon') && e.source_id === 'cdp.network'); assert.ok(beacon.has_post_data === true && beacon.request_headers && Object.keys(beacon.request_headers).length > 0, 'and it carries what DevTools gives: headers and a body: ' + JSON.stringify({ h: Object.keys(beacon.request_headers || {}), b: beacon.has_post_data }));
      const left = ev.find((e) => e.type === 'finish-page-left'); assert.ok(left && reqs.every((e) => e.event_sequence > left.event_sequence), 'they were sent after the recorder left the page');
      const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev; const obs = M.deriveObservations(mod, es, M.extractIndicators(mod, es));
      assert.ok(!obs.some((o) => o.id === 'request-without-devtools-event'), 'no request is told as having no DevTools record: ' + JSON.stringify(obs.filter((o) => /devtools/.test(o.id)).map((o) => o.title)));
      const pol = ev.find((e) => e.type === 'capture-policy'); assert.ok(pol && /RenderDocument/.test(String(pol.frame_reuse || '')), 'the capture policy says how frames are kept: ' + JSON.stringify(pol && pol.frame_reuse));
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'what a page sends as it is left at finish has a DevTools record', sources: reqs.map((e) => e.source_id) }));
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
