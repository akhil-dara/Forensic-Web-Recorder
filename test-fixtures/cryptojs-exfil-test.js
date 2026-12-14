'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed text encrypted in the page with a script library (CryptoJS) before it is sent: no Web Crypto call is made, so until round
// 47 nothing followed it. The page hook now watches window.CryptoJS and wraps each cipher's encrypt; the message and the result go
// to the recorder in memory, as for Web Crypto. The page below carries a stand-in shaped like crypto-js (a core that assigns
// window.CryptoJS, then an AES part added to it afterwards, as crypto-js's own files do; WordArray words and sigBytes; a result whose
// toString() is the OpenSSL "Salted__" form in base64, broken into lines of 64 characters as the CryptoJS build on a real site
// does). Its cipher is a toy, not AES: the test is about the path, not the cipher.
// A made-up value is typed into a password field as a person types; the page then
//  1. encrypts a JSON object holding it with a passphrase and sends result.toString() (line breaks inside) in a JSON body (/hit/aes),
//  2. encrypts the value alone and sends only the ciphertext, as hex, in the query (/hit/hex),
//  3. encrypts an unrelated sentence and sends that (/hit/neg): not typed text, so nothing is reported for it.
// Expected: one script-crypto-encrypt event per call naming CryptoJS.AES.encrypt (sizes, calling script; no input or output),
// typed-text-encrypted for calls 1 and 2 only, typed-secret-sent for /hit/aes and /hit/hex only, each citing its call; the
// wrapped encrypt reads as the page's own source; no event holds the value. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Lib4-Test@Key'; // made up

const LIB_CORE = `(function (root, factory) { root.CryptoJS = factory(); }(this, function () {
  var C = {}; var lib = C.lib = {};
  function WordArray(words, sigBytes) { this.words = words; this.sigBytes = sigBytes; }
  WordArray.prototype.toString = function (enc) { return (enc || C.enc.Hex).stringify(this); };
  lib.WordArray = { create: function (w, s) { w = w || []; return new WordArray(w, s === undefined ? w.length * 4 : s); } };
  function bytesOf(wa) { var out = []; for (var i = 0; i < wa.sigBytes; i++) out.push((wa.words[i >>> 2] >>> (24 - (i % 4) * 8)) & 255); return out; }
  function fromBytes(b) { var w = []; for (var i = 0; i < b.length; i++) w[i >>> 2] |= (b[i] & 255) << (24 - (i % 4) * 8); return lib.WordArray.create(w, b.length); }
  C.enc = {
    Utf8: { parse: function (s) { var u = new TextEncoder().encode(s); return fromBytes(Array.from(u)); } },
    Hex: { stringify: function (wa) { return bytesOf(wa).map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); } },
    Base64: { stringify: function (wa) { var s = btoa(String.fromCharCode.apply(null, bytesOf(wa))); var out = ''; for (var i = 0; i < s.length; i += 64) out += s.slice(i, i + 64) + String.fromCharCode(10); return out; } }
  };
  C._bytesOf = bytesOf; C._fromBytes = fromBytes;
  return C;
}));`;
// added later, as crypto-js's aes.js adds CryptoJS.AES to the existing object
const LIB_AES = `(function () { var C = CryptoJS;
  function CipherParams(ct, salt) { this.ciphertext = ct; this.salt = salt; }
  CipherParams.prototype.toString = function () { return C.enc.Base64.stringify(C._fromBytes([83, 97, 108, 116, 101, 100, 95, 95].concat(C._bytesOf(this.salt), C._bytesOf(this.ciphertext)))); };
  C.AES = { encrypt: function (message, key, cfg) { var m = typeof message === 'string' ? C.enc.Utf8.parse(message) : message; var k = new TextEncoder().encode(String(key));
      var salt = Array.from(crypto.getRandomValues(new Uint8Array(8))); var ct = C._bytesOf(m).map(function (b, i) { return b ^ k[i % k.length] ^ salt[i % 8]; });
      return new CipherParams(C._fromBytes(ct), C._fromBytes(salt)); }, decrypt: function () { return null; } };
}());`;

const PAGE = `<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<script>${LIB_CORE}</script>
<script>${LIB_AES}</script>
<script>
function post(u, body) { return fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body }); }
var want = ${SECRET.length};
var t = setInterval(function () { var v = document.getElementById('p').value; if (v.length < want) return; clearInterval(t);
  setTimeout(async function () {
    var shape = Function.prototype.toString.call(CryptoJS.AES.encrypt);
    var c1 = CryptoJS.AES.encrypt(JSON.stringify({ u: 'someone', p: v }), 'a passphrase');
    await post('/hit/aes', JSON.stringify({ d: c1.toString(), shape: shape.indexOf('TextEncoder') >= 0 && shape.indexOf('[native code]') < 0 }));
    var c2 = CryptoJS.AES.encrypt(v, 'another passphrase');
    await fetch('/hit/hex?d=' + c2.ciphertext.toString());
    var c3 = CryptoJS.AES.encrypt('an unrelated sentence that nobody typed here', 'a passphrase');
    await post('/hit/neg', JSON.stringify({ d: c3.toString() }));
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
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'cryptojs-exfil', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '6000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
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
  assert.deepEqual([...hits.keys()].sort(), ['/hit/aes', '/hit/hex', '/hit/neg'], 'the server got the three requests');
  assert.equal(JSON.parse(hits.get('/hit/aes').toString()).shape, true, 'the wrapped encrypt reads as the page’s own source');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  assert.ok(!text.includes(SECRET) && !text.includes(SECRET.slice(0, 9)), 'no event holds the typed value');
  const calls = ev.filter((e) => e.type === 'script-crypto-encrypt');
  assert.deepEqual(calls.map((e) => e.api), ['CryptoJS.AES.encrypt', 'CryptoJS.AES.encrypt', 'CryptoJS.AES.encrypt'], 'one event per library call: ' + JSON.stringify(calls));
  assert.ok(calls.every((e) => e.input_bytes > 0 && e.output_bytes > 0 && e.input === undefined && e.output === undefined && /called CryptoJS\.AES\.encrypt/.test(e.note)), 'sizes only, named by the function called');
  assert.ok(calls.every((e) => Array.isArray(e.caller) && e.caller.some((f) => /^http:\/\/127\.0\.0\.1:\d+\/$/.test(f.url))), 'the page script is named as the caller: ' + JSON.stringify(calls.map((e) => e.caller)));
  assert.equal(ev.filter((e) => e.type === 'web-crypto-encrypt').length, 0, 'no Web Crypto call is claimed');
  const encd = ev.filter((e) => e.type === 'typed-text-encrypted');
  assert.equal(encd.length, 2, 'typed-text-encrypted for the two calls given typed text: ' + JSON.stringify(encd));
  assert.ok(encd.every((e) => e.whole_value === true && e.field_label === 'Password' && /a call to CryptoJS\.AES\.encrypt/.test(e.note)), 'the whole value went into each, named by the call: ' + JSON.stringify(encd.map((e) => e.note)));
  const sent = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), enc: e.encoding, whole: e.whole_value, api: (byId.get(e.encrypt_event_id) || {}).api }));
  assert.ok(sent.some((f) => f.at === '/hit/aes' && f.whole && f.api === 'CryptoJS.AES.encrypt' && /CryptoJS\.AES\.encrypt \(a page script library\)/.test(f.enc) && /base64/.test(f.enc) && /line breaks inside it taken out/.test(f.enc)), 'the result sent as its base64 string, line breaks and all, is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/hex' && f.whole && f.api === 'CryptoJS.AES.encrypt' && /hex/.test(f.enc)), 'the ciphertext alone, sent as hex, is found: ' + JSON.stringify(sent));
  assert.ok(!sent.some((f) => f.at === '/hit/neg'), 'the unrelated encryption is not reported: ' + JSON.stringify(sent));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typed text encrypted with CryptoJS, then sent', calls: calls.length, sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
