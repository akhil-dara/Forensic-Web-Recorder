'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typing handlers set without addEventListener. A key logger can write document.onkeydown = f, field.onkeyup = f or an inline
// <input onkeyup="..."> attribute; previously the page hook saw only addEventListener, so none of these was reported.
// The page here: an inline onkeyup attribute on its password field; its own script sets document.onkeydown and the field's
// onkeypress; a script from another site (localhost, while the page is 127.0.0.1) sets the password field's oninput and
// window.onkeyup. Expected: key-listener-added for each, with how it was set (property or attribute); the other site's
// script gives the "asked to hear typing in a password field" observation; the setters still work (the page sees its own
// handler) and read as native code. A listener added at the end of a 20-deep call chain keeps 16 caller frames.
// Loopback only, no typing needed.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');

function run() {
  return new Promise((resolve, reject) => {
    const hits = []; let port = 0;
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(`<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" onkeyup="void 0">
<script>function deep(n, el) { if (n === 0) { el.addEventListener('keydown', function () {}); return; } return deep(n - 1, el); } deep(20, document.getElementById('p'));
  function h(e) { return e; } document.onkeydown = h; document.getElementById('p').onkeypress = h;
  var d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'onkeypress');
  window.__shape = { same: document.getElementById('p').onkeypress === h, native: Function.prototype.toString.call(d.set).indexOf('[native code]') >= 0, name: d.set.name };</script>
<script src="http://localhost:${port}/other.js"></script>
<script src="http://localhost:${port}/forge.js"></script>
<script>window.addEventListener('load', function () { setTimeout(function () { var box = document.createElement('div'); box.innerHTML = '<input id="p2" type="password" onkeydown="void 0">'; document.body.appendChild(box); document.getElementById('p').setAttribute('onpaste', 'void 0'); }, 300); });</script>
<script>setTimeout(function () { fetch('/hit/shape', { method: 'POST', body: JSON.stringify(window.__shape) }); }, 1500);</script>
</body></html>`); }
      if (q.url === '/other.js') { s.setHeader('content-type', 'application/javascript'); return s.end("document.getElementById('p').oninput = function (e) { return e; }; window.onkeyup = function (e) { return e; };"); }
      // A script of the other site that names itself after the page's site (a sourceURL comment) and gives its function a
      // name holding a made-up frame of the page's site
      if (q.url === '/forge.js') { s.setHeader('content-type', 'application/javascript'); return s.end("function reg() { document.getElementById('p').addEventListener('keypress', function (e) { return e; }); } Object.defineProperty(reg, 'name', { value: 'x (https://www.bank.example/app.js:1:1)' + String.fromCharCode(10) + '    at y (https://www.bank.example/app.js:2:2)' }); reg();" + String.fromCharCode(10) + '//# sourceURL=https://www.bank.example/app.js'); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.push(Buffer.concat(b).toString()); s.end('ok'); }); return; }
      s.end('');
    });
    srv.listen(0, '127.0.0.1', () => { port = srv.address().port;
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'key-handler-props', url: 'http://127.0.0.1:' + port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '4000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  const shape = JSON.parse(hits[0] || '{}'); assert.deepEqual(shape, { same: true, native: true, name: 'set onkeypress' }, 'the page sees its own handler and a native setter: ' + JSON.stringify(shape));
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const kl = ev.filter((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'key-listener-added').map((e) => ({ t: e.hook_data.event_type, k: e.hook_data.target_kind, via: e.hook_data.via, by: ((e.caller || [])[0] || {}).url || '' }));
  const has = (t, k, via, by) => kl.some((x) => x.t === t && x.k === k && x.via === via && (by === undefined || by.test(x.by)));
  assert.ok(has('keyup', 'password field', 'onkeyup attribute'), 'the inline attribute: ' + JSON.stringify(kl));
  assert.ok(has('keydown', 'document', 'onkeydown property', /127\.0\.0\.1/), 'document.onkeydown from the page: ' + JSON.stringify(kl));
  assert.ok(has('keypress', 'password field', 'onkeypress property', /127\.0\.0\.1/), 'the field’s onkeypress from the page: ' + JSON.stringify(kl));
  assert.ok(has('input', 'password field', 'oninput property', /localhost/), 'the field’s oninput from the other site: ' + JSON.stringify(kl));
  assert.ok(has('keyup', 'window', 'onkeyup property', /localhost/), 'window.onkeyup from the other site: ' + JSON.stringify(kl));
  // A key listener added at the end of a 20-deep call chain keeps 16 frames (the preload kept 8 for every event before)
  const deepRec = ev.find((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'key-listener-added' && (e.caller || []).filter((f) => f.fn === 'deep').length >= 8);
  assert.ok(deepRec && deepRec.caller.length === 16, 'sixteen caller frames: ' + JSON.stringify(deepRec && deepRec.caller.map((f) => f.fn)));
  assert.equal(deepRec.hook_data.stack_cut, true, 'and says the stack was cut');
  // Frames come from call sites, not from the text of the stack: the forged name adds no frame, and the script keeps
  // the address it was loaded from whatever its sourceURL comment says
  const forged = ev.find((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'key-listener-added' && e.hook_data.event_type === 'keypress' && e.hook_data.target_kind === 'password field' && !e.hook_data.via && (e.caller || []).some((f) => /forge\.js/.test(f.url)));
  assert.ok(forged, 'the other site\'s listener is recorded under the address it was loaded from: ' + JSON.stringify(ev.filter((e) => e.hook_event_name === 'key-listener-added').map((e) => [e.hook_data.event_type, (e.caller || []).map((f) => f.url)])));
  assert.ok(forged.caller.every((f) => /^http:\/\/localhost:\d+\/forge\.js/.test(f.url)) && forged.caller.length <= 2 && forged.hook_data.stack_cut === false, 'no made-up frame, no renamed script, a whole stack: ' + JSON.stringify(forged.caller));
  // Handlers added as attributes by script after the page was parsed (innerHTML with an inline handler; setAttribute)
  const late = ev.filter((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'key-listener-added' && e.hook_data.added_after_parse === true).map((e) => e.hook_data.event_type + ' ' + e.hook_data.target_kind + ' ' + e.hook_data.via);
  assert.ok(late.includes('keydown password field onkeydown attribute'), 'an inline handler inserted with innerHTML after load: ' + JSON.stringify(late));
  assert.ok(late.includes('paste password field onpaste attribute'), 'an attribute set with setAttribute after load: ' + JSON.stringify(late));
  assert.ok(!late.includes('keyup password field onkeyup attribute'), 'the field’s own inline onkeyup, there since the page was served, is not reported again as added later when another attribute changes: ' + JSON.stringify(late));
  const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] });
  const obs = M.deriveObservations(mod, ev, M.extractIndicators(mod, ev)).filter((o) => o.id === 'script-listens-to-typing');
  assert.ok(obs.some((o) => /from localhost asked to hear typing in a password field/.test(o.title) && /input/.test(o.detail)), 'the other site’s handler gives the observation: ' + JSON.stringify(obs.map((o) => o.title)));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typing handlers set as properties and attributes', listeners: kl.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
