'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed text encrypted in the page with node-forge before it is sent. forge's ciphers keep state: a page makes one with
// forge.cipher.createCipher(algorithm, key), starts it, gives it the text through update() (a forge byte buffer, in one or more
// calls), calls finish(), and reads cipher.output; an RSA public key (forge.pki.publicKeyFromPem, which makes the key through
// forge.pki.setRsaPublicKey) has its own encrypt(bytes, scheme). Previously, neither was followed. The page carries a stand-in
// shaped like forge (window.forge: util.createBuffer and its byte buffer with bytes(), getBytes(), putBuffer(); util.encode64 and
// encodeUtf8; cipher.createCipher and cipher.createDecipher returning a BlockCipher whose start, update and finish are on its
// prototype; pki.publicKeyFromPem calling pki.setRsaPublicKey; random.getBytesSync). Its ciphers are toys: the test is about the path.
// A made-up value is typed into a password field as a person types; the page then
//  1. encrypts a JSON object holding it with AES-CBC, given in two update() calls, and sends cipher.output as base64 (/hit/aes),
//  2. encrypts the value with an RSA public key (RSA-OAEP) and sends the result as hex in the address (/hit/rsa),
//  3. decrypts something with createDecipher (not an encryption: no call is reported),
//  4. encrypts an unrelated sentence with AES-CBC and sends that (/hit/neg): not typed text, so nothing is reported for it.
// Expected: script-crypto-encrypt for calls 1, 2 and 4 (forge.cipher.createCipher, forge.pki.publicKey.encrypt), typed-text-encrypted
// for 1 and 2, typed-secret-sent for /hit/aes and /hit/rsa only, each citing its call; the page's own results are unchanged (the
// page decrypts call 1 with its own key and gets the text back); no event holds the value. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Forge5-Rsa@Key'; // made up

const LIB_FORGE = `(function () { var forge = { util: {}, cipher: {}, pki: { rsa: {} }, random: {} };
  function ByteStringBuffer(b) { this.data = b || ''; this.read = 0; }
  ByteStringBuffer.prototype.length = function () { return this.data.length - this.read; };
  ByteStringBuffer.prototype.bytes = function (n) { return n === undefined ? this.data.slice(this.read) : this.data.slice(this.read, this.read + n); };
  ByteStringBuffer.prototype.getBytes = function (n) { var r = this.bytes(n); this.read += r.length; return r; };
  ByteStringBuffer.prototype.putBytes = function (s) { this.data += s; return this; };
  ByteStringBuffer.prototype.putBuffer = function (b) { return this.putBytes(b.getBytes()); };
  ByteStringBuffer.prototype.toHex = function () { var s = ''; for (var i = this.read; i < this.data.length; i++) s += ('0' + this.data.charCodeAt(i).toString(16)).slice(-2); return s; };
  forge.util.ByteStringBuffer = ByteStringBuffer;
  forge.util.encodeUtf8 = function (s) { return unescape(encodeURIComponent(s)); };
  forge.util.createBuffer = function (input, enc) { return new ByteStringBuffer(enc === 'utf8' ? forge.util.encodeUtf8(input) : (input || '')); };
  forge.util.encode64 = function (s) { return btoa(s); };
  forge.random.getBytesSync = function (n) { var u = crypto.getRandomValues(new Uint8Array(n)); var s = ''; for (var i = 0; i < n; i++) s += String.fromCharCode(u[i]); return s; };
  function BlockCipher(o) { this.algorithm = o.algorithm; this.key = o.key; this._decrypt = o.decrypt; /* as forge: an algorithm object with a name, and _decrypt */ this._input = new ByteStringBuffer(); this.output = null; }
  BlockCipher.prototype.start = function (opts) { this.iv = (opts && opts.iv) || ''; this._input = new ByteStringBuffer(); this.output = new ByteStringBuffer(); this._pos = 0; };
  BlockCipher.prototype.update = function (input) { if (input) this._input.putBuffer(input); var s = this._input.getBytes(); var k = this.key; var out = '';
    for (var i = 0; i < s.length; i++) out += String.fromCharCode(s.charCodeAt(i) ^ k.charCodeAt((this._pos++) % k.length)); this.output.putBytes(out); };
  BlockCipher.prototype.finish = function () { if (!this._decrypt) this.output.putBytes(forge.random.getBytesSync(16)); else this.output.data = this.output.data.slice(0, this.output.data.length - 16 > 0 ? this.output.data.length - 16 : 0); return true; };
  forge.cipher.BlockCipher = BlockCipher;
  forge.cipher.createCipher = function (algorithm, key) { return new BlockCipher({ algorithm: { name: algorithm }, key: key, decrypt: false }); };
  forge.cipher.createDecipher = function (algorithm, key) { return new BlockCipher({ algorithm: { name: algorithm }, key: key, decrypt: true }); };
  forge.pki.setRsaPublicKey = forge.pki.rsa.setPublicKey = function (n, e) { var key = { n: n, e: e };
    key.encrypt = function (data, scheme) { var out = ''; for (var i = 0; i < 128; i++) out += String.fromCharCode((data.charCodeAt(i % data.length) ^ n.charCodeAt(i % n.length) ^ (i * 29)) & 255); return out; };
    key.verify = function () { return false; }; return key; };
  forge.pki.publicKeyFromPem = function (pem) { return forge.pki.setRsaPublicKey(String(pem).slice(0, 40), 65537); };
  window.forge = forge; }());`;

const PAGE = `<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<script>${LIB_FORGE}</script>
<script>
function post(u, body) { return fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body }); }
function aes(text, parts) { var key = 'k-' + Math.random().toString(36).slice(2, 14); var c = forge.cipher.createCipher('AES-CBC', key); c.start({ iv: forge.random.getBytesSync(16) });
  var u = forge.util.encodeUtf8(text); var cut = parts > 1 ? Math.floor(u.length / 2) : u.length; c.update(forge.util.createBuffer(u.slice(0, cut))); if (cut < u.length) c.update(forge.util.createBuffer(u.slice(cut))); c.finish();
  var out = c.output.getBytes(); var d = forge.cipher.createDecipher('AES-CBC', key); d.start({ iv: '' }); d.update(forge.util.createBuffer(out)); d.finish(); return { out: out, back: d.output.getBytes() === u }; }
var want = ${SECRET.length};
var t = setInterval(function () { var v = document.getElementById('p').value; if (v.length < want) return; clearInterval(t);
  setTimeout(async function () {
    var a1 = aes(JSON.stringify({ u: 'someone', p: v }), 2);
    await post('/hit/aes', JSON.stringify({ d: forge.util.encode64(a1.out), back: a1.back }));
    var pub = forge.pki.publicKeyFromPem('-----BEGIN PUBLIC KEY-----MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA-----END PUBLIC KEY-----');
    var r2 = forge.util.createBuffer(pub.encrypt(forge.util.encodeUtf8(v), 'RSA-OAEP')).toHex();
    await fetch('/hit/rsa?d=' + r2);
    var a4 = aes('an unrelated sentence that nobody typed here', 1);
    await post('/hit/neg', JSON.stringify({ d: forge.util.encode64(a4.out) }));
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
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'forge-exfil', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '6000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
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
  assert.deepEqual([...hits.keys()].sort(), ['/hit/aes', '/hit/neg', '/hit/rsa'], 'the server got the three requests');
  assert.equal(JSON.parse(hits.get('/hit/aes').toString()).back, true, 'the page decrypts its own result and gets its text back: the wrappers left the cipher working');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  assert.ok(!text.includes(SECRET) && !text.includes(SECRET.slice(0, 9)), 'no event holds the typed value');
  const calls = ev.filter((e) => e.type === 'script-crypto-encrypt');
  assert.deepEqual(calls.map((e) => e.api), ['forge.cipher.createCipher', 'forge.pki.publicKey.encrypt', 'forge.cipher.createCipher'], 'one event per encryption, none for the decryptions: ' + JSON.stringify(calls.map((e) => [e.api, e.algorithm])));
  assert.ok(calls[0].algorithm === 'forge AES-CBC' && /RSA-OAEP/.test(calls[1].algorithm), 'the algorithm is named: ' + JSON.stringify(calls.map((e) => e.algorithm)));
  assert.ok(calls.every((e) => e.input_bytes > 0 && e.output_bytes > 0 && e.input === undefined && e.output === undefined), 'sizes only');
  assert.ok(calls.every((e) => Array.isArray(e.caller) && e.caller.some((f) => /^http:\/\/127\.0\.0\.1:\d+\/$/.test(f.url))), 'the page script is named as the caller: ' + JSON.stringify(calls.map((e) => e.caller)));
  const libs = ev.filter((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'script-crypto-library').map((e) => e.hook_data.library);
  assert.ok(libs.includes('node-forge'), 'the library is reported when the hook starts following it: ' + JSON.stringify(libs));
  const encd = ev.filter((e) => e.type === 'typed-text-encrypted');
  assert.deepEqual(encd.map((e) => /a call to (\S+)/.exec(e.note)[1]).sort(), ['forge.cipher.createCipher', 'forge.pki.publicKey.encrypt'], 'typed-text-encrypted for the two encryptions given typed text: ' + JSON.stringify(encd.map((e) => e.note)));
  assert.ok(encd.every((e) => e.whole_value === true && e.field_label === 'Password'), 'the whole value went into each (the AES one across two update calls)');
  const sent = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), enc: e.encoding, whole: e.whole_value, api: (byId.get(e.encrypt_event_id) || {}).api }));
  assert.ok(sent.some((f) => f.at === '/hit/aes' && f.whole && f.api === 'forge.cipher.createCipher' && /base64/.test(f.enc)), 'the AES output sent as base64 is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/rsa' && f.whole && f.api === 'forge.pki.publicKey.encrypt' && /hex/.test(f.enc)), 'the RSA output sent as hex in the address is found: ' + JSON.stringify(sent));
  assert.ok(!sent.some((f) => f.at === '/hit/neg'), 'the unrelated encryption is not reported: ' + JSON.stringify(sent));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typed text encrypted with node-forge, then sent', calls: calls.length, sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
