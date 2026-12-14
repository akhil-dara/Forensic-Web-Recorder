'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed text encrypted in the page with the sjcl or tweetnacl library before it is sent. Until then the recorder followed
// Web Crypto, CryptoJS and JSEncrypt only, so text a page encrypted with sjcl.encrypt or nacl.secretbox / nacl.box and then sent was
// not found. The page below carries stand-ins shaped like the libraries: sjcl on window.sjcl, whose encrypt(password, text) returns
// sjcl's JSON string ({"iv":...,"ct":"<base64>"}); tweetnacl on window.nacl, whose secretbox(msg, nonce, key) and box(msg, nonce,
// publicKey, secretKey) take and return Uint8Array, with secretbox.open, secretbox.keyLength and box.after on the functions, and
// tweetnacl-util on nacl.util. Their ciphers are toys, not AES or XSalsa20: the test is about the path, not the cipher.
// A made-up value is typed into a password field as a person types; the page then
//  1. encrypts a JSON object holding it with sjcl.encrypt and sends the whole JSON string in a JSON body (/hit/sjcl),
//  2. encrypts the value with nacl.secretbox and sends the box as base64 in the address (/hit/secretbox),
//  3. encrypts a JSON object holding it with nacl.box and sends the box as raw bytes (/hit/box),
//  4. encrypts an unrelated sentence with sjcl.encrypt and sends that (/hit/neg): not typed text, so nothing is reported for it.
// Expected: one script-crypto-encrypt event per call naming the function (sizes and calling script only), typed-text-encrypted for
// calls 1 to 3, typed-secret-sent for /hit/sjcl, /hit/secretbox and /hit/box only, each citing its call; nacl.secretbox keeps its
// open, keyLength and the rest, and reads as the page's own source; no event holds the value. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Nacl7-Sjcl@Key'; // made up

const LIB_SJCL = `(function () { var b64 = function (u) { var s = ''; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); };
  window.sjcl = { encrypt: function (password, plaintext, params) { /* toy: xor with the password and a random salt, then an 8-byte tag */
      var m = new TextEncoder().encode(String(plaintext)); var k = new TextEncoder().encode(String(password)); var salt = crypto.getRandomValues(new Uint8Array(8)); var iv = crypto.getRandomValues(new Uint8Array(16));
      var ct = new Uint8Array(m.length + 8); for (var i = 0; i < m.length; i++) ct[i] = m[i] ^ k[i % k.length] ^ salt[i % 8]; ct.set(crypto.getRandomValues(new Uint8Array(8)), m.length);
      return '{"iv":"' + b64(iv) + '","v":1,"iter":10000,"ks":128,"ts":64,"mode":"ccm","adata":"","cipher":"aes","salt":"' + b64(salt) + '","ct":"' + b64(ct) + '"}'; },
    decrypt: function () { return null; }, codec: {}, json: {} }; }());`;
const LIB_NACL = `(function () { var nacl = {};
  function toy(msg, key) { var out = new Uint8Array(msg.length + 16); out.set(crypto.getRandomValues(new Uint8Array(16)), 0); for (var i = 0; i < msg.length; i++) out[16 + i] = msg[i] ^ key[i % key.length] ^ 0x5a; return out; }
  nacl.secretbox = function (msg, nonce, key) { if (!(msg instanceof Uint8Array)) throw new TypeError('unexpected type, use Uint8Array'); return toy(msg, key); };
  nacl.secretbox.open = function () { return null; }; nacl.secretbox.keyLength = 32; nacl.secretbox.nonceLength = 24; nacl.secretbox.overheadLength = 16;
  nacl.box = function (msg, nonce, publicKey, secretKey) { return toy(msg, publicKey); };
  nacl.box.before = function () { return new Uint8Array(32); }; nacl.box.after = nacl.secretbox; nacl.box.open = function () { return null; }; nacl.box.keyPair = function () { return { publicKey: crypto.getRandomValues(new Uint8Array(32)), secretKey: crypto.getRandomValues(new Uint8Array(32)) }; };
  nacl.randomBytes = function (n) { return crypto.getRandomValues(new Uint8Array(n)); };
  nacl.util = { decodeUTF8: function (s) { return new TextEncoder().encode(s); }, encodeBase64: function (u) { var s = ''; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); } };
  window.nacl = nacl; }());`;

const PAGE = `<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<script>${LIB_SJCL}</script>
<script>${LIB_NACL}</script>
<script>
function post(u, body, type) { return fetch(u, { method: 'POST', headers: { 'content-type': type || 'application/json' }, body: body }); }
var want = ${SECRET.length};
var t = setInterval(function () { var v = document.getElementById('p').value; if (v.length < want) return; clearInterval(t);
  setTimeout(async function () {
    var src = Function.prototype.toString.call(nacl.secretbox);
    var shape = { open: typeof nacl.secretbox.open === 'function', keyLength: nacl.secretbox.keyLength, nonceLength: nacl.secretbox.nonceLength, overhead: nacl.secretbox.overheadLength, after: typeof nacl.box.after === 'function', keyPair: typeof nacl.box.keyPair === 'function', own: src.indexOf('unexpected type') >= 0 && src.indexOf('[native code]') < 0 };
    var s1 = sjcl.encrypt('a password', JSON.stringify({ u: 'someone', p: v }));
    await post('/hit/sjcl', JSON.stringify({ d: s1, shape: shape }));
    var key = nacl.randomBytes(32), nonce = nacl.randomBytes(24);
    var b2 = nacl.secretbox(nacl.util.decodeUTF8(v), nonce, key);
    await fetch('/hit/secretbox?d=' + encodeURIComponent(nacl.util.encodeBase64(b2)));
    var kp = nacl.box.keyPair();
    var b3 = nacl.box(nacl.util.decodeUTF8(JSON.stringify({ p: v })), nonce, kp.publicKey, kp.secretKey);
    await post('/hit/box', b3, 'application/octet-stream');
    var s4 = sjcl.encrypt('a password', 'an unrelated sentence that nobody typed here');
    await post('/hit/neg', JSON.stringify({ d: s4 }));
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
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'sjcl-nacl-exfil', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '6000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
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
  assert.deepEqual([...hits.keys()].sort(), ['/hit/box', '/hit/neg', '/hit/secretbox', '/hit/sjcl'], 'the server got the four requests');
  const shape = JSON.parse(hits.get('/hit/sjcl').toString()).shape;
  assert.deepEqual(shape, { open: true, keyLength: 32, nonceLength: 24, overhead: 16, after: true, keyPair: true, own: true }, 'nacl.secretbox keeps its properties and reads as the page’s own source: ' + JSON.stringify(shape));
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  assert.ok(!text.includes(SECRET) && !text.includes(SECRET.slice(0, 9)), 'no event holds the typed value');
  const calls = ev.filter((e) => e.type === 'script-crypto-encrypt');
  assert.deepEqual(calls.map((e) => e.api), ['sjcl.encrypt', 'nacl.secretbox', 'nacl.box', 'sjcl.encrypt'], 'one event per library call: ' + JSON.stringify(calls.map((e) => [e.api, e.algorithm])));
  assert.ok(calls.every((e) => e.input_bytes > 0 && e.output_bytes > 0 && e.input === undefined && e.output === undefined && new RegExp('called ' + e.api.replace('.', '[.]')).test(e.note)), 'sizes only, named by the function called');
  assert.ok(calls.every((e) => Array.isArray(e.caller) && e.caller.some((f) => /^http:\/\/127\.0\.0\.1:\d+\/$/.test(f.url))), 'the page script is named as the caller: ' + JSON.stringify(calls.map((e) => e.caller)));
  const libs = ev.filter((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'script-crypto-library').map((e) => e.hook_data.library);
  assert.ok(libs.includes('sjcl') && libs.includes('tweetnacl'), 'the libraries are reported when the hook starts following them: ' + JSON.stringify(libs));
  const encd = ev.filter((e) => e.type === 'typed-text-encrypted');
  assert.deepEqual(encd.map((e) => /a call to (\S+)/.exec(e.note)[1]).sort(), ['nacl.box', 'nacl.secretbox', 'sjcl.encrypt'], 'typed-text-encrypted for the three calls given typed text: ' + JSON.stringify(encd.map((e) => e.note)));
  assert.ok(encd.every((e) => e.whole_value === true && e.field_label === 'Password'), 'the whole value went into each');
  const sent = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), enc: e.encoding, whole: e.whole_value, api: (byId.get(e.encrypt_event_id) || {}).api }));
  assert.ok(sent.some((f) => f.at === '/hit/sjcl' && f.whole && f.api === 'sjcl.encrypt' && /base64/.test(f.enc)), 'the sjcl JSON result sent whole is found by its ct: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/secretbox' && f.whole && f.api === 'nacl.secretbox' && /base64/.test(f.enc)), 'the secretbox sent as base64 in the address is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/box' && f.whole && f.api === 'nacl.box'), 'the box sent as raw bytes is found: ' + JSON.stringify(sent));
  assert.ok(!sent.some((f) => f.at === '/hit/neg'), 'the unrelated encryption is not reported: ' + JSON.stringify(sent));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typed text encrypted with sjcl or tweetnacl, then sent', calls: calls.length, sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
