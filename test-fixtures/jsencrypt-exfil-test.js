'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed text encrypted in the page with JSEncrypt (RSA in page script, used by login pages to encrypt a password before it is sent;
// JSEncrypt 2.3.1 is a global on a real retail login page) and then sent. Previously, nothing followed it. The page hook now
// wraps JSEncrypt.prototype.encrypt on window.JSEncrypt; the text and the result go to the recorder in memory, as for Web Crypto
// and CryptoJS. The page carries a stand-in shaped like JSEncrypt (UMD: window.JSEncrypt = the class; setPublicKey; encrypt(text)
// returns base64, or false). Its cipher is a toy, not RSA: the test is about the path. A made-up value is typed into a password
// field as a person types; the page then
//  1. encrypts the value and posts it URL-encoded in a form body, as a login form does (/hit/form),
//  2. encrypts a JSON object holding it and sends the result in a JSON body (/hit/json),
//  3. encrypts an unrelated sentence and sends that (/hit/neg): not typed text, so nothing is reported for it,
//  4. encrypts a long JSON object holding it with encryptLong, which some JSEncrypt builds add (the text in chunks,
//     the results joined, base64), and sends that (/hit/long).
// Expected: one script-crypto-encrypt event per call naming JSEncrypt.prototype.encrypt (sizes, calling script; no input or
// output), typed-text-encrypted for calls 1 and 2, typed-secret-sent for /hit/form and /hit/json only, each citing its call;
// the wrapped encrypt reads as the page's own source; no event holds the value. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Rsa6-Test@Key'; // made up

const LIB = `!function (a, b) { b(a); }(window, function (a) {
  function Xb(opts) { this.key = null; }
  Xb.prototype.setPublicKey = function (pem) { this.key = String(pem); };
  Xb.prototype.encrypt = function (text) { try { var k = this.key || 'k'; var u = new TextEncoder().encode(String(text)); var out = new Uint8Array(128);
      for (var i = 0; i < 128; i++) out[i] = (u[i % u.length] ^ k.charCodeAt(i % k.length) ^ (i * 37)) & 255; var s = ''; for (var j = 0; j < out.length; j++) s += String.fromCharCode(out[j]); return btoa(s); } catch (e) { return false; } };
  Xb.prototype.encryptLong = function (text) { var k = this.key || 'k'; var u = new TextEncoder().encode(String(text)); var n = Math.ceil(u.length / 100); var out = new Uint8Array(n * 128);
      for (var c = 0; c < n; c++) for (var i = 0; i < 128; i++) out[c * 128 + i] = (u[c * 100 + (i % 100)] ^ k.charCodeAt(i % k.length) ^ (i * 41)) & 255; var s = ''; for (var j = 0; j < out.length; j++) s += String.fromCharCode(out[j]); return btoa(s); };
  Xb.version = '2.3.1'; a.JSEncrypt = Xb; });`;

const PAGE = `<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<script>${LIB}</script>
<script>
function post(u, type, body) { return fetch(u, { method: 'POST', headers: { 'content-type': type }, body: body }); }
var want = ${SECRET.length};
var t = setInterval(function () { var v = document.getElementById('p').value; if (v.length < want) return; clearInterval(t);
  setTimeout(async function () {
    var c = new JSEncrypt(); c.setPublicKey('-----BEGIN PUBLIC KEY-----MIGfMA0made-up-----END PUBLIC KEY-----');
    var shape = Function.prototype.toString.call(JSEncrypt.prototype.encrypt);
    await post('/hit/form', 'application/x-www-form-urlencoded', 'loginname=someone&nloginpwd=' + encodeURIComponent(c.encrypt(v)) + '&shape=' + (shape.indexOf('TextEncoder') >= 0 && shape.indexOf('[native code]') < 0));
    await post('/hit/json', 'application/json', JSON.stringify({ d: c.encrypt(JSON.stringify({ u: 'someone', p: v })) }));
    await post('/hit/neg', 'application/json', JSON.stringify({ d: c.encrypt('an unrelated sentence that nobody typed here') }));
    await post('/hit/long', 'application/json', JSON.stringify({ d: c.encryptLong(JSON.stringify({ u: 'someone', p: v, note: 'padding '.repeat(30) })) }));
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
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'jsencrypt-exfil', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '6000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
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
  assert.deepEqual([...hits.keys()].sort(), ['/hit/form', '/hit/json', '/hit/long', '/hit/neg'], 'the server got the four requests');
  assert.ok(/&shape=true$/.test(hits.get('/hit/form').toString()), 'the wrapped encrypt reads as the page’s own source');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  assert.ok(!text.includes(SECRET) && !text.includes(SECRET.slice(0, 9)), 'no event holds the typed value');
  const calls = ev.filter((e) => e.type === 'script-crypto-encrypt');
  assert.deepEqual(calls.map((e) => e.api), ['JSEncrypt.prototype.encrypt', 'JSEncrypt.prototype.encrypt', 'JSEncrypt.prototype.encrypt', 'JSEncrypt.prototype.encryptLong'], 'one event per library call: ' + JSON.stringify(calls.map((e) => e.api)));
  assert.ok(calls.slice(0, 3).every((e) => e.input_bytes > 0 && e.output_bytes === 128 && e.input === undefined && e.output === undefined && /called JSEncrypt\.prototype\.encrypt/.test(e.note)), 'sizes only, named by the function called: ' + JSON.stringify(calls.map((e) => [e.output_bytes, e.note])));
  const encd = ev.filter((e) => e.type === 'typed-text-encrypted');
  assert.equal(encd.length, 3, 'typed-text-encrypted for the three calls given typed text: ' + JSON.stringify(encd));
  assert.ok(encd.every((e) => e.whole_value === true && e.field_label === 'Password' && /a call to JSEncrypt\.prototype\.encrypt/.test(e.note)), 'named by the call: ' + JSON.stringify(encd.map((e) => e.note)));
  const sent = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), enc: e.encoding, whole: e.whole_value, api: (byId.get(e.encrypt_event_id) || {}).api }));
  assert.ok(sent.some((f) => f.at === '/hit/form' && f.whole && f.api === 'JSEncrypt.prototype.encrypt' && /JSEncrypt\.prototype\.encrypt \(a page script library\)/.test(f.enc) && /base64/.test(f.enc) && /URL-encoded/.test(f.enc)), 'the result sent URL-encoded in a form body is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/json' && f.whole && f.api === 'JSEncrypt.prototype.encrypt'), 'the result sent in a JSON body is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/long' && f.whole && f.api === 'JSEncrypt.prototype.encryptLong'), 'the encryptLong result sent in a JSON body is found: ' + JSON.stringify(sent));
  assert.ok(!sent.some((f) => f.at === '/hit/neg'), 'the unrelated encryption is not reported: ' + JSON.stringify(sent));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typed text encrypted with JSEncrypt, then sent', calls: calls.length, sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
