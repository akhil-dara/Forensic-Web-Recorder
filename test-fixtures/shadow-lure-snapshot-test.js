'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A lure drawn after load inside a closed shadow root, then removed. A ClickFix kit's loader puts a fake check box with
// Win+R instructions on the page two seconds after it loads, inside a closed shadow root, deletes its own script element, and takes the
// box away four seconds later. Previously, no DOM snapshot held the box: snapshots were read with outerHTML, which leaves out shadow
// roots (in five of thirteen saved real ClickFix cases the instructions shown were in no snapshot), and a page adding under 300
// characters by itself was not snapshotted at all. Expected: a snapshot taken because lure wording was shown, read with shadow roots
// included, holding the box inside <template shadowrootmode="closed">, and a screenshot at the same moment; the finish snapshot shows the
// box and the script gone. The marker words are put together at run time so that the script's own text never matches. The
// elements the page removed are described in the mutation summaries (tag, id, sizes, a script's address or length; no text), and the
// case says what the page removed after it showed lure wording. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');

const PAGE = `<!doctype html><html><head><title>Shop</title></head><body style="font:16px sans-serif"><h1 id="h">Welcome to the shop</h1><div id="host"></div>
<script id="loader">setTimeout(function () { var j = function (a) { return a.join(' '); }; var r = document.getElementById('host').attachShadow({ mode: 'closed' });
  r.innerHTML = '<div style="position:fixed;inset:20% 25%;background:#fff;border:2px solid #333;padding:20px"><b>' + j(['Verify', 'you', 'are', 'human']) + '</b><p>' + j(['Press', 'Win', '+', 'R,', 'then', 'Ctrl', '+', 'V,', 'then', 'Enter']) + '</p><p id="m">' + ['SHADOW', 'BOX', 'MARK'].join('-') + '</p></div>';
  var me = document.getElementById('loader'); if (me) me.remove(); }, 2000);
setTimeout(function () { var h = document.getElementById('host'); if (h) h.remove(); document.getElementById('h').textContent = 'Thanks'; }, 6000);</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(q.url === '/' ? PAGE : ''); });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'shadow-lure-snapshot', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '9000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const files = fs.readdirSync(path.join(dir, 'artifacts')); const read = (sha) => { const f = files.find((n) => n.startsWith(sha)); return f ? fs.readFileSync(path.join(dir, 'artifacts', f), 'utf8') : ''; };
  const t0 = Date.parse(ev[0].timestamp_utc); const at = (e) => Date.parse(e.timestamp_utc) - t0;
  const lure = ev.find((e) => e.type === 'lure-text-detected' && (e.families || []).includes('clickfix-instructions')); assert.ok(lure, 'the instructions were detected as shown: ' + JSON.stringify(ev.filter((e) => /lure/.test(e.type)).map((e) => e.type)));
  const snaps = ev.filter((e) => e.type === 'dom-snapshot'); const shown = snaps.filter((e) => e.reason === 'lure-text-shown');
  assert.ok(shown.length === 1, 'one snapshot because lure wording was shown: ' + JSON.stringify(snaps.map((e) => [e.reason, Math.round(at(e))])));
  const html = read(shown[0].sha256); assert.ok(/<template shadowrootmode="closed">[\s\S]*SHADOW-BOX-MARK/.test(html), 'it holds the box from the closed shadow root: ' + html.replace(/\s+/g, ' ').slice(0, 600));
  assert.ok(/devtools-dom/.test(shown[0].read_via || (ev.find((e) => e.type === 'artifact-created' && e.artifact_id === shown[0].artifact_id) || {}).read_via || 'devtools-dom'), 'read with shadow roots included');
  const shots = ev.filter((e) => e.type === 'screenshot' && /lure-text-shown/.test(e.label || e.reason || '')); assert.ok(shots.length >= 1, 'a screenshot when the wording was shown: ' + JSON.stringify(ev.filter((e) => e.type === 'screenshot').map((e) => e.label || e.reason)));
  const fin = read(snaps.find((e) => e.reason === 'finish').sha256); assert.ok(!/SHADOW-BOX-MARK/.test(fin) && !/id="loader"/.test(fin) && /Thanks/.test(fin), 'the finish snapshot shows the box and the loader script gone');
  const removed = ev.filter((e) => e.type === 'dom-mutation-summary').flatMap((e) => e.removed_elements || []);
  assert.ok(removed.some((r) => r.tag === 'script' && r.id === 'loader' && r.inline_chars > 100), 'the loader script that removed itself is described: ' + JSON.stringify(removed).slice(0, 600));
  assert.ok(removed.some((r) => r.tag === 'div' && r.id === 'host'), 'the box\u2019s host is described: ' + JSON.stringify(removed).slice(0, 600));
  assert.ok(!JSON.stringify(removed).includes('SHADOW') && !JSON.stringify(removed).includes('Verify'), 'no text of what was removed');
  const model = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mm.events || ev; const obs = model.deriveObservations(mm, es, model.extractIndicators(mm, es));
  const ro = obs.find((o) => o.id === 'page-removed-after-lure'); assert.ok(ro && ro.weight === 'notable' && /script#loader/.test(ro.detail) && /div#host/.test(ro.detail), 'the case says what the page removed after showing lure wording: ' + JSON.stringify(obs.map((o) => [o.id, o.weight, o.title])));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'a lure drawn in a closed shadow root after load, then removed', snapshots: snaps.map((e) => e.reason + '@' + (at(e) / 1000).toFixed(1)) }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
