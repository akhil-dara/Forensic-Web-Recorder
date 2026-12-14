'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typing into contenteditable elements (rich editors, div-based fields) instead of <input>. An editable element has no .value, so the
// recorder reads the text of its editing root. Two runs, each typing a made-up value as a person types:
//  1. a contenteditable labelled "Password": the page sends its text as written and in base64. Each send is found as typed-secret-sent;
//     no journal event holds the value (the input event carries a length and hash only, the key events are redacted, and the
//     element's text is left out of the target description).
//  2. an ordinary contenteditable "Message" editor: its text is journaled like any text field, and a SHA-256 of it sent by the page is
//     found as typed-value-hash-sent.
// Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const crypto = require('crypto'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Edit9-Test@Key'; // made up
const NOTE = 'river gate meeting 0731 fwrtest'; // made up

function page(label, sendCode) {
  return `<!doctype html><html><body>
<div id="ed" contenteditable="true" role="textbox" aria-label="${label}" style="width:420px;height:40px;border:1px solid #888;padding:4px"></div>
<script>
function post(u, body) { fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body }); }
var want = ${label === 'Password' ? SECRET.length : NOTE.length};
var t = setInterval(function () { var v = document.getElementById('ed').innerText.replace(/\\s+$/, ''); if (v.length < want) return; clearInterval(t);
  setTimeout(function () { ${sendCode} /* A hover over the page root, whose text holds the editable element's text (a hover over <html> once journaled a typed password as the root's text) */ setTimeout(function () { document.documentElement.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); document.body.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); }, 400); }, 600);
}, 200);
</script></body></html>`;
}
const RUNS = [
  { id: 'editable-secret', label: 'Password', value: SECRET, send: "post('/hit/plain', JSON.stringify({ p: v })); post('/hit/b64', JSON.stringify({ d: btoa(v) }));", paths: ['/hit/plain', '/hit/b64'] },
  { id: 'editable-note', label: 'Message', value: NOTE, send: "crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)).then(function (b) { var h = Array.from(new Uint8Array(b)).map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); post('/hit/hash', JSON.stringify({ h: h })); });", paths: ['/hit/hash'] },
];

function runOne(run) {
  return new Promise((resolve, reject) => {
    const hits = new Map(); const html = page(run.label, run.send);
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(html); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url, Buffer.concat(b)); s.end('ok'); }); return; }
      s.end('');
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: run.id, url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '5000', FWR_LURE_TYPE: run.value, FWR_LURE_TYPE_FIELD: 'contenteditable', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  for (const run of RUNS) {
    const { code, log, hits } = await runOne(run);
    assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
    assert.ok(/typing a \d+-character test value into contenteditable field/.test(log), run.id + ': the driver typed into the editable element: ' + log.slice(-1500));
    assert.deepEqual([...hits.keys()].sort(), [...run.paths].sort(), run.id + ': the server got the requests');
    const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
    const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '');
    const inputs = ev.filter((e) => e.type === 'input' && e.field && e.field.type === 'contenteditable');
    assert.ok(inputs.length >= run.value.length - 2, run.id + ': input events from the editable element: ' + inputs.length);
    const last = inputs[inputs.length - 1];
    if (run.label === 'Password') {
      assert.ok(inputs.every((e) => e.field.sensitive === true && e.field.value === undefined), run.id + ': the editable password field is treated as sensitive');
      assert.equal(last.field.value_length, SECRET.length, run.id + ': the last input event has the full length');
      // the page sent the value as written in one request body: that request is evidence and keeps what was sent. No event the
      // recorder writes about the typing (input, key, click, findings) holds the value or its first part.
      const roots = ev.filter((e) => e.type === 'hover' && e.target && /^(HTML|BODY)$/.test(e.target.tag)); assert.ok(roots.length >= 1 && roots.every((e) => e.target.text === '' && /left out/.test(e.target.text_withheld || '')), run.id + ': a hover over the page root leaves out the text of the sensitive editable element it holds: ' + JSON.stringify(roots.map((e) => e.target)));
      const holders = ev.filter((e) => JSON.stringify(e).includes(SECRET.slice(0, 9)));
      assert.deepEqual(holders.map((e) => e.type + ' ' + rel(e.url)), ['network-request /hit/plain'], run.id + ': only the page’s own request holds the value: ' + JSON.stringify(holders.map((e) => e.type)));
      assert.ok(inputs.every((e) => !e.target || (e.target.text === '' && /left out/.test(e.target.text_withheld || ''))), run.id + ': the target description leaves the text out');
      const found = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), enc: e.encoding, whole: e.whole_value, len: e.value_length }));
      assert.ok(found.some((f) => f.at === '/hit/plain' && f.enc === 'as written' && f.whole === true && f.len === SECRET.length), 'the text sent as written is found: ' + JSON.stringify(found));
      assert.ok(found.some((f) => f.at === '/hit/b64' && /base64/.test(f.enc) && f.whole === true && f.len === SECRET.length), 'the text sent in base64 is found: ' + JSON.stringify(found));
    } else {
      assert.equal(last.field.sensitive, false, run.id + ': an ordinary editor is not sensitive');
      assert.equal(last.field.value, NOTE, run.id + ': its text is journaled like a text field');
      const sha = crypto.createHash('sha256').update(NOTE).digest('hex'); assert.equal(JSON.parse(hits.get('/hit/hash').toString()).h, sha, 'the page sent the SHA-256 of the text');
      const found = ev.filter((e) => e.type === 'typed-value-hash-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), e }));
      assert.ok(found.some((f) => f.at === '/hit/hash'), 'the hash of the typed text is found: ' + JSON.stringify(found.map((f) => f.e)));
    }
    const v = await verifyCase(dir); assert.equal(v.valid, true, run.id + ': the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
    console.log(JSON.stringify({ ok: true, run: run.id, inputs: inputs.length }));
  }
  console.log(JSON.stringify({ ok: true, test: 'contenteditable typing and exfiltration' }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
