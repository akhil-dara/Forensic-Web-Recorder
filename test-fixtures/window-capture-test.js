'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A page that stops input and keydown at the window, in the capture phase. The
// preload listened for typing on the document; a page script's capture listener on window runs before that and can stop the event
// there, so the recorder saw no input or keydown at all and never learnt the typed value, while the field still filled (nothing is
// cancelled) and the page could send it. The preload now listens on the window, in the capture phase, from before any page script,
// so its listeners run first. The page here stops both events at the window, builds the value from the field, and sends it.
// Expected: input and keydown events for the field; typed-secret-sent for the request; the page's own listeners still run (it gets
// the value) and the key-listener-added event for them is still recorded. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Window7-Capture@Key'; // made up
const PAGE = `<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<script>
var seen = 0;
window.addEventListener('input', function (e) { seen++; e.stopImmediatePropagation(); }, true);
window.addEventListener('keydown', function (e) { e.stopImmediatePropagation(); }, true);
var want = ${SECRET.length};
var t = setInterval(async function () { var v = document.getElementById('p').value; if (v.length < want) return; clearInterval(t);
  await fetch('/hit/plain', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ p: v, page_listener_calls: seen }) }); }, 200);
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = new Map();
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url.split('?')[0], Buffer.concat(b)); s.end('ok'); }); return; }
      s.end('');
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'window-capture', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '4000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  const body = JSON.parse((hits.get('/hit/plain') || '{}').toString()); assert.equal(body.p, SECRET, 'the field filled and the page sent it');
  assert.ok(body.page_listener_calls >= SECRET.length, 'the page listener still ran for each input: ' + body.page_listener_calls);
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  const inputs = ev.filter((e) => e.type === 'input' && e.field && e.field.name === 'password'); const keys = ev.filter((e) => e.type === 'keydown');
  assert.ok(inputs.length >= SECRET.length, 'the input events are recorded: ' + inputs.length); assert.ok(keys.length >= SECRET.length, 'the keydown events are recorded: ' + keys.length);
  const sent = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), whole: e.whole_value }));
  assert.ok(sent.some((f) => f.at === '/hit/plain' && f.whole), 'the value sent is found: ' + JSON.stringify(sent));
  assert.ok(ev.some((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'key-listener-added' && e.hook_data && e.hook_data.target_kind === 'window'), 'the page listener on window is still reported');
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typing stopped at the window by the page is still recorded', inputs: inputs.length, keys: keys.length, sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
