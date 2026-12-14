'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed text encrypted in the page with Web Crypto before it is sent. The encrypted bytes cannot be read, so the recorder
// looks at what goes into crypto.subtle.encrypt and what comes out: the input is matched in memory against what was typed
// into sensitive fields, and when it holds such text, the output is looked for in what leaves the page. A made-up value is
// typed into a password field as a person types; the page then
//  1. encrypts a JSON object holding it with AES-GCM and sends the result as base64 in a JSON body (/hit/gcm),
//  2. encrypts the value alone with RSA-OAEP and sends the result as hex in the query (/hit/rsa),
//  3. encrypts unrelated text with AES-GCM and sends that as base64 (/hit/neg): not typed text, so nothing is reported for it.
// Expected: one web-crypto-encrypt event per call (algorithm, sizes, calling script; no input or output), typed-text-encrypted
// for calls 1 and 2 only, and typed-secret-sent for /hit/gcm and /hit/rsa only, each citing its encrypt event. No event holds
// the value. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Crypt7-Test@Key'; // made up

const PAGE = `<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<script>
function b64(buf) { var s = ''; var u = new Uint8Array(buf); for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }
function hex(buf) { return Array.from(new Uint8Array(buf)).map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
function post(u, body) { return fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body }); }
var want = ${SECRET.length};
var t = setInterval(function () { var v = document.getElementById('p').value; if (v.length < want) return; clearInterval(t);
  setTimeout(async function () {
    var enc = new TextEncoder(); var S = crypto.subtle;
    var k = await S.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var c1 = await S.encrypt({ name: 'AES-GCM', iv: iv }, k, enc.encode(JSON.stringify({ u: 'someone', p: v })));
    await post('/hit/gcm', JSON.stringify({ iv: b64(iv), d: b64(c1) }));
    var rk = await S.generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, false, ['encrypt', 'decrypt']);
    var c2 = await S.encrypt({ name: 'RSA-OAEP' }, rk.publicKey, enc.encode(v));
    await fetch('/hit/rsa?d=' + hex(c2));
    var c3 = await S.encrypt({ name: 'AES-GCM', iv: iv }, k, enc.encode('an unrelated sentence that nobody typed here'));
    await post('/hit/neg', JSON.stringify({ d: b64(c3) }));
  }, 600);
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
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'webcrypto-exfil', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '6000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.ok(/typing a \d+-character test value into password field/.test(log), 'the driver typed into the password field: ' + log.slice(-1500));
  assert.deepEqual([...hits.keys()].sort(), ['/hit/gcm', '/hit/neg', '/hit/rsa'], 'the server got the three requests');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  assert.ok(!text.includes(SECRET) && !text.includes(SECRET.slice(0, 9)), 'no event holds the typed value');
  const calls = ev.filter((e) => e.type === 'web-crypto-encrypt');
  assert.deepEqual(calls.map((e) => e.algorithm), ['AES-GCM', 'RSA-OAEP', 'AES-GCM'], 'one event per encrypt call: ' + JSON.stringify(calls));
  assert.ok(calls.every((e) => e.input_bytes > 0 && e.output_bytes > 0 && e.input === undefined && e.output === undefined), 'sizes only');
  assert.ok(calls.every((e) => Array.isArray(e.caller) && e.caller.some((f) => /^http:\/\/127\.0\.0\.1:\d+\/$/.test(f.url))), 'the page script is named as the caller: ' + JSON.stringify(calls.map((e) => e.caller)));
  assert.equal(calls[1].output_bytes, 256, 'RSA-OAEP 2048 gives 256 bytes');
  const encd = ev.filter((e) => e.type === 'typed-text-encrypted');
  assert.deepEqual(encd.map((e) => byId.get(e.ref_event_id) && byId.get(e.ref_event_id).algorithm), ['AES-GCM', 'RSA-OAEP'], 'typed-text-encrypted for the two calls given typed text: ' + JSON.stringify(encd));
  assert.ok(encd.every((e) => e.whole_value === true && e.value_length === SECRET.length && e.field_label === 'Password'), 'the whole value went into each: ' + JSON.stringify(encd));
  const sent = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), enc: e.encoding, whole: e.whole_value, alg: (byId.get(e.encrypt_event_id) || {}).algorithm }));
  assert.ok(sent.some((f) => f.at === '/hit/gcm' && f.whole && f.alg === 'AES-GCM' && /encrypted in the page with Web Crypto \(AES-GCM\)/.test(f.enc) && /base64/.test(f.enc)), 'the AES-GCM output sent as base64 is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/rsa' && f.whole && f.alg === 'RSA-OAEP' && /RSA-OAEP/.test(f.enc) && /hex/.test(f.enc)), 'the RSA-OAEP output sent as hex is found: ' + JSON.stringify(sent));
  assert.ok(!sent.some((f) => f.at === '/hit/neg'), 'the unrelated encryption is not reported: ' + JSON.stringify(sent));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typed text encrypted with Web Crypto, then sent', calls: calls.length, sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
