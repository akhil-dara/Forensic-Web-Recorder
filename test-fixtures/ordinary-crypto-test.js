'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Text typed into an ordinary field, encrypted in the page before it is sent. An encrypt
// call's input was compared only with what was typed into sensitive fields, so a page that encrypts a typed e-mail address (or a
// message, a name, an account id) and sends the result left no finding: the value is in the journal, but its encrypted form cannot be
// matched afterwards. The page here encrypts JSON holding the typed address with AES-GCM (Web Crypto) and posts the output, base64, to
// another site (localhost, while the page is 127.0.0.1).
// Expected: typed-text-encrypted for the call (an ordinary field), typed-text-sent-encrypted for the request, citing both; the case
// model says the text was encrypted in the page and sent to another site (notable). Loopback only; the address is made up.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const MAIL = 'fwr.ordinary7@example.test';
const PAGE = `<!doctype html><html><body><h1>Newsletter</h1><input id="e" type="email" name="email" aria-label="Email" style="width:320px">
<script>
var sent = false; var t = setInterval(async function () { var v = document.getElementById('e').value; if (v.length < ${MAIL.length} || sent) return; sent = true; clearInterval(t);
  var key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']); var iv = crypto.getRandomValues(new Uint8Array(12));
  var ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(JSON.stringify({ email: v, list: 'weekly' }))));
  var b = ''; for (var i = 0; i < ct.length; i++) b += String.fromCharCode(ct[i]);
  fetch(location.protocol + '//localhost:' + location.port + '/hit/enc', { method: 'POST', mode: 'no-cors', body: JSON.stringify({ d: btoa(b) }) });
}, 200);
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = [];
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.push(Buffer.concat(b).toString()); s.end('ok'); }); return; }
      s.end('');
    });
    srv.listen(0, () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'ordinary-crypto', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '4000', FWR_LURE_TYPE: MAIL, FWR_LURE_TYPE_FIELD: 'email', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.equal(hits.length, 1, 'the page sent the encrypted address: ' + log.slice(-500)); assert.ok(!hits[0].includes(MAIL), 'not in the clear');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const typed = ev.filter((e) => e.type === 'input' && e.field && e.field.name === 'email'); assert.ok(typed.length && typed[typed.length - 1].field.value === MAIL && typed[typed.length - 1].field.sensitive === false, 'the field is an ordinary one: its value is journaled');
  const enc = ev.filter((e) => e.type === 'typed-text-encrypted'); assert.ok(enc.length >= 1 && enc.every((e) => e.sensitive === false && e.whole_value && /an ordinary field/.test(e.note)), 'the encrypt call is tied to the typed text: ' + JSON.stringify(enc.map((e) => [e.sensitive, e.whole_value])));
  const call = ev.find((e) => e.event_id === enc[0].ref_event_id); assert.ok(call && call.type === 'web-crypto-encrypt', 'and cites the call');
  const req = ev.find((e) => e.type === 'network-request' && /\/hit\/enc/.test(e.url || '')); const out = ev.filter((e) => e.type === 'typed-text-sent-encrypted');
  assert.ok(out.length === 1 && out[0].ref_event_id === req.event_id && out[0].encrypt_event_id === call.event_id && out[0].host === 'localhost' && out[0].same_site === false && /base64/.test(out[0].encoding), 'the output is found in the request to the other site: ' + JSON.stringify(out.map((e) => [e.host, e.same_site, e.encoding])));
  assert.ok(!ev.some((e) => e.type === 'typed-secret-sent'), 'not reported as text from a sensitive field');
  const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const obs = M.deriveObservations(mod, mod.events || ev, M.extractIndicators(mod, mod.events || ev));
  const o = obs.find((x) => x.id === 'typed-text-encrypted-sent'); assert.ok(o && o.weight === 'notable' && /was encrypted in the page and sent to localhost, a different site from the page \(127\.0\.0\.1\)/.test(o.title) && /ordinary one/.test(o.detail), JSON.stringify(o));
  const call2 = obs.find((x) => x.id === 'typed-text-encrypted'); assert.ok(call2 && /an ordinary field/.test(call2.detail) && /found in what the page sent to localhost/.test(call2.detail), call2 && call2.detail);
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'text typed into an ordinary field, encrypted, then sent', calls: enc.length, sent: out.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
