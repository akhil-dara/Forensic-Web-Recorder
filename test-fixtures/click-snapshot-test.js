'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// The page after a click. A picture is taken at a click; a DOM snapshot was not. A lure that shows its instructions when
// the visitor clicks "Verify you are human", with no navigation and no typing, and takes them away again, left their markup in no
// snapshot: the load snapshot is from before, the finish snapshot from after.
// The page here shows a check box; a click on it puts a block of steps on the page 200 ms later and removes it after 5 s. (No
// clipboard write: this test is about the snapshot.) Expected: a DOM snapshot with reason after-click that holds the steps; the
// finish snapshot without them; no more than two after-click snapshots; the case verifies. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SHOWN = '<ol class="verification-steps" data-shown="yes">'; // as the DOM holds it; the page's script puts it together from two parts
const PAGE = `<!doctype html><html><head><title>Just a moment</title></head><body><h1>Checking your browser</h1>
<label id="box" style="display:inline-block;padding:14px;border:1px solid #888;font:16px sans-serif"><input type="checkbox" id="chk" style="width:22px;height:22px"> Verify you are human</label><div id="steps"></div>
<script>
var steps = document.getElementById('steps');
document.getElementById('chk').addEventListener('click', function () {
  setTimeout(function () { steps.innerHTML = '<ol class="verification-steps" data-shown="' + 'yes' + '"><li class="step step-1">Open the menu of this window.</li><li class="step step-2">Choose the entry named Verification.</li><li class="step step-3">Wait until the box turns green.</li></ol>'; }, 200);
  setTimeout(function () { steps.innerHTML = ''; }, 5000); });
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(PAGE); });
    srv.listen(0, () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'click-snapshot', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_LOAD_MS: '3000', FWR_LURE_AFTER_CLICK_MS: '8000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; }); const timer = setTimeout(() => child.kill(), 240000);
      child.on('exit', (code) => { clearTimeout(timer); srv.close(); resolve({ code, log }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const r = await run(); assert.equal(r.code, 0, r.log.slice(-1500)); const m = r.log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  const files = fs.readdirSync(path.join(dir, 'artifacts')); const html = (e) => fs.readFileSync(path.join(dir, 'artifacts', files.find((x) => x.startsWith(e.sha256))), 'utf8');
  assert.ok(ev.some((e) => e.type === 'click' && e.is_trusted !== false), 'the check box was clicked: ' + r.log.slice(-400)); assert.equal(ev.filter((e) => /^clipboard-write/.test(e.type)).length, 0, 'no clipboard write');
  const snaps = ev.filter((e) => e.type === 'dom-snapshot'); const after = snaps.filter((e) => e.reason === 'after-click');
  assert.ok(after.length >= 1 && after.length <= 2, 'a snapshot after the click: ' + JSON.stringify(snaps.map((e) => e.reason)));
  assert.ok(after.some((e) => html(e).includes(SHOWN)), 'it holds what the click put on the page');
  const load = snaps.find((e) => e.reason === 'load'); const fin = snaps.find((e) => e.reason === 'finish'); assert.ok(load && !html(load).includes(SHOWN), 'the load snapshot is from before the click'); assert.ok(fin && !html(fin).includes(SHOWN), 'the finish snapshot is from after the steps were taken away');
  const click = ev.find((e) => e.type === 'click' && e.is_trusted !== false); assert.ok(after[0].event_sequence > click.event_sequence, 'journaled after the click');
  console.log(JSON.stringify({ ok: true, test: 'a DOM snapshot of the page after a click', snapshots: snaps.map((e) => e.reason) }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
