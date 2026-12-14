'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A password field inside a closed shadow root. From outside a closed root an event's target is the custom element that
// holds it, and the field and its value cannot be read, so previously a password typed there was not known to the recorder:
// keys were redacted (in case the field was sensitive) and what the page then sent was not matched. The page hook now sees each
// closed root when it is made (attachShadow) and listens inside it; a field's value goes to the recorder in memory, as the preload's
// own fields do. The page below holds a <login-box> whose closed root has a password field and a text field; it focuses the password
// field itself (the test runner types into the focused element, since it cannot find a field in a closed root) and, once the value
// is typed, sends it as written in a JSON body (/hit/plain) and base64 in the address (/hit/b64).
// Expected: input events for the field, marked as from a closed shadow root, sensitive, with no value; typed-secret-sent for
// /hit/plain and /hit/b64; the custom element's own behaviour unchanged (the page reads its field); no event holds the value but the
// request the page sent it in as written; the
// hook's listener is not visible to the page (the root is closed and nothing is added to window). Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Closed3-Shadow@Key'; // made up

const PAGE = `<!doctype html><html><body><p>sign in</p>
<login-box></login-box>
<script>
var field = null;
class LoginBox extends HTMLElement { constructor() { super(); var r = this.attachShadow({ mode: 'closed' });
  r.innerHTML = '<label>Password <input id="pw" type="password" name="password" aria-label="Password" style="width:300px"></label><input id="nick" type="text" name="nickname" aria-label="Nickname">';
  field = r.getElementById('pw'); } }
customElements.define('login-box', LoginBox);
window.addEventListener('load', function () { setTimeout(function () { field.focus(); }, 200); });
/* the page keeps its field focused (focus can leave it when the window is reported hidden, as in runs from 2026-12-05 21:14 UTC on) */
field.addEventListener('blur', function () { setTimeout(function () { if (field.value.length < want) field.focus(); }, 0); });
var want = ${SECRET.length};
var t = setInterval(async function () { var v = field.value; if (v.length < want) return; clearInterval(t);
  var seen = { host_shadow: document.querySelector('login-box').shadowRoot, own: Object.getOwnPropertyNames(window).filter(function (k) { return /fwr/i.test(k); }), as: Function.prototype.toString.call(Element.prototype.attachShadow), as_name: Element.prototype.attachShadow.name };
  await fetch('/hit/plain', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'someone', password: v, seen: seen }) });
  await fetch('/hit/b64?p=' + encodeURIComponent(btoa(v)));
}, 200);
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
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'closed-shadow', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '2500', FWR_LURE_AFTER_TYPE_MS: '5000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FOCUSED: '1', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.ok(/typing a \d+-character test value into focused field/.test(log), 'the driver typed into the element the page focused: ' + log.slice(-1500));
  assert.deepEqual([...hits.keys()].sort(), ['/hit/b64', '/hit/plain'], 'the page read its own field (its behaviour unchanged) and sent both requests');
  const plain = JSON.parse(hits.get('/hit/plain').toString()); assert.equal(plain.password, SECRET, 'the page got the typed value from its field');
  assert.deepEqual(plain.seen, { host_shadow: null, own: [], as: 'function attachShadow() { [native code] }', as_name: 'attachShadow' }, 'the root stays closed to the page, nothing named fwr is on window, and attachShadow reads as the browser function: ' + JSON.stringify(plain.seen));
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  const inputs = ev.filter((e) => e.type === 'input' && /read by the recorder page hook/.test(String(e.closed_shadow_root || '')));
  const outer = ev.filter((e) => e.type === 'input' && e.target && e.target.tag === 'LOGIN-BOX');
  assert.ok(outer.length >= SECRET.length && outer.every((e) => e.field === undefined && /cannot see/.test(String(e.closed_shadow_root))), 'input events of the preload itself name the custom element, say its inside is not visible, and claim no value: ' + JSON.stringify(outer[0]));
  assert.ok(inputs.length >= SECRET.length, 'an input event per key, marked as from a closed shadow root: ' + inputs.length);
  assert.ok(inputs.every((e) => e.field && e.field.type === 'password' && e.field.name === 'password' && e.field.sensitive === true && e.field.value === undefined && /login-box/.test(e.closed_shadow_root)), 'the field is named, sensitive and its value withheld: ' + JSON.stringify(inputs[0]));
  assert.ok(inputs.some((e) => e.field.value_length === SECRET.length), 'the value length is recorded as it grows');
  const sent = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), enc: e.encoding, whole: e.whole_value, label: e.field_label }));
  assert.ok(sent.some((f) => f.at === '/hit/plain' && f.whole && f.label === 'Password'), 'the value sent as written is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/b64' && f.whole && /base64/.test(f.enc)), 'the value sent as base64 in the address is found: ' + JSON.stringify(sent));
  const holding = ev.filter((e) => JSON.stringify(e).includes(SECRET.slice(0, 10))).map((e) => e.type + ' ' + rel(e.url));
  assert.deepEqual(holding, ['network-request /hit/plain'], 'no event the recorder made holds the value: only the request the page sent it in, as written: ' + JSON.stringify(holding));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'a password typed into a closed shadow root, then sent', inputs: inputs.length, sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
