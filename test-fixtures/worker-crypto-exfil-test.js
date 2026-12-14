'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed text encrypted with Web Crypto inside a Web Worker before it is sent. The page hook on crypto.subtle.encrypt does not run in
// workers, so a page that hands what was typed to a worker and lets the worker encrypt it would leave no trace of the encryption.
// A made-up value is typed into a password field as a person types; the page then
//  1. posts it to a worker loaded from /w.js, which encrypts a JSON object holding it with AES-GCM and sends the result itself as
//     base64 in a JSON body (/hit/wa); the worker also encrypts unrelated text and sends that (/hit/neg): nothing is reported for it;
//  2. posts it to a worker made from a blob, which encrypts the value alone with AES-CBC and hands the result back to the page, and
//     the page sends it as hex in the query (/hit/wb).
// Each worker keeps SubtleCrypto.prototype.encrypt from its first line and calls that copy, replaces every console method and lists
// its global names: the hooks must be in place before the worker's script and invisible to it.
// Expected: one web-crypto-encrypt event per worker call, naming the worker's script as the caller; typed-text-encrypted for the two
// calls given typed text; typed-secret-sent for /hit/wa and /hit/wb only, each citing its encrypt event. No event holds the value.
// Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Wrk9-Cipher@Val'; // made up

// what each worker does on its first lines: keep encrypt, watch the console, list its global names
const PROLOGUE = `
const savedEncrypt = SubtleCrypto.prototype.encrypt; const startNames = Object.getOwnPropertyNames(self); const seen = [];
['debug', 'log', 'info', 'warn', 'error', 'trace', 'dir'].forEach(function (k) { const o = console[k]; console[k] = function () { seen.push(k); if (o) return o.apply(console, arguments); }; });
function probe() { return { seen: seen, added: Object.getOwnPropertyNames(self).filter(function (n) { return startNames.indexOf(n) < 0; }), fwr: startNames.filter(function (n) { return /fwr|^_[0-9a-f]{18}$/i.test(n); }), enc_src: Function.prototype.toString.call(SubtleCrypto.prototype.encrypt), enc_len: SubtleCrypto.prototype.encrypt.length, own: Object.prototype.hasOwnProperty.call(crypto.subtle, 'encrypt') }; }
function b64(buf) { var s = ''; var u = new Uint8Array(buf); for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }
`;
const WORKER_A = PROLOGUE + `
self.onmessage = async function (e) {
  var enc = new TextEncoder(); var S = crypto.subtle;
  var k = await S.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']); var iv = crypto.getRandomValues(new Uint8Array(12));
  var c1 = await savedEncrypt.call(S, { name: 'AES-GCM', iv: iv }, k, enc.encode(JSON.stringify({ u: 'someone', p: e.data })));
  await fetch('/hit/wa', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ iv: b64(iv), d: b64(c1) }) });
  var c2 = await S.encrypt({ name: 'AES-GCM', iv: iv }, k, enc.encode('an unrelated sentence that nobody typed here'));
  await fetch('/hit/neg', { method: 'POST', body: JSON.stringify({ d: b64(c2) }) });
  await fetch('/report/a', { method: 'POST', body: JSON.stringify(probe()) });
  self.postMessage('done');
};`;
const WORKER_B = PROLOGUE + `
self.onmessage = async function (e) {
  var S = crypto.subtle; var k = await S.generateKey({ name: 'AES-CBC', length: 128 }, false, ['encrypt']); var iv = crypto.getRandomValues(new Uint8Array(16));
  var c = await savedEncrypt.call(S, { name: 'AES-CBC', iv: iv }, k, new TextEncoder().encode(e.data));
  self.postMessage({ c: c, probe: probe() });
};`;
const PAGE = `<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<script>
function hex(buf) { return Array.from(new Uint8Array(buf)).map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
var want = ${SECRET.length};
var t = setInterval(function () { var v = document.getElementById('p').value; if (v.length < want) return; clearInterval(t);
  setTimeout(function () {
    var a = new Worker('/w.js'); a.onmessage = function () {
      var b = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(WORKER_B)}], { type: 'text/javascript' })));
      b.onmessage = function (e) { fetch('/hit/wb?d=' + hex(e.data.c)).then(function () { return fetch('/report/b', { method: 'POST', body: JSON.stringify(e.data.probe) }); }); };
      b.postMessage(v);
    };
    a.postMessage(v);
  }, 600);
}, 200);
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = new Map(); const reports = {};
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url === '/w.js') { s.setHeader('content-type', 'application/javascript'); return s.end(WORKER_A); }
      if (q.url.startsWith('/hit/') || q.url.startsWith('/report/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { const body = Buffer.concat(b); if (q.url.startsWith('/report/')) { try { reports[q.url.slice(8)] = JSON.parse(body.toString()); } catch (_) { reports[q.url.slice(8)] = { unparseable: true }; } } else hits.set(q.url.split('?')[0], body); s.end('ok'); }); return; }
      s.statusCode = 404; s.end('');
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'worker-crypto-exfil', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '7000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits, reports }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits, reports } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.ok(/typing a \d+-character test value into password field/.test(log), 'the driver typed into the password field: ' + log.slice(-1500));
  assert.deepEqual([...hits.keys()].sort(), ['/hit/neg', '/hit/wa', '/hit/wb'], 'the server got the three requests');
  // what the workers could see
  for (const w of ['a', 'b']) {
    const r = reports[w]; assert.ok(r && !r.unparseable, 'worker ' + w + ' reported');
    assert.deepEqual(r.seen, [], 'worker ' + w + ': the hooks make no console call');
    assert.deepEqual(r.added, [], 'worker ' + w + ': no name added to the worker global');
    assert.deepEqual(r.fwr, [], 'worker ' + w + ': no recorder or binding name on the worker global');
    assert.ok(/^function encrypt\(\) \{ \[native code\] \}$/.test(r.enc_src), 'worker ' + w + ': encrypt reads as native: ' + r.enc_src);
    assert.equal(r.enc_len, 3, 'worker ' + w + ': encrypt keeps its length'); assert.equal(r.own, false, 'worker ' + w + ': nothing added to crypto.subtle');
  }
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  assert.ok(!text.includes(SECRET) && !text.includes(SECRET.slice(0, 9)), 'no event holds the typed value');
  const calls = ev.filter((e) => e.type === 'web-crypto-encrypt');
  assert.deepEqual(calls.map((e) => e.algorithm).sort(), ['AES-CBC', 'AES-GCM', 'AES-GCM'], 'one event per worker encrypt call: ' + JSON.stringify(calls.map((e) => [e.algorithm, e.target_type])));
  assert.ok(calls.every((e) => e.input_bytes > 0 && e.output_bytes > 0 && e.input === undefined && e.output === undefined), 'sizes only');
  assert.ok(calls.every((e) => e.target_type === 'worker'), 'each call is attributed to a worker: ' + JSON.stringify(calls.map((e) => e.target_type)));
  assert.ok(calls.filter((e) => e.algorithm === 'AES-GCM').every((e) => Array.isArray(e.caller) && e.caller.some((f) => /\/w\.js$/.test(f.url))), 'the worker script is named as the caller: ' + JSON.stringify(calls.map((e) => e.caller)));
  assert.ok(calls.filter((e) => e.algorithm === 'AES-CBC').every((e) => Array.isArray(e.caller) && e.caller.some((f) => /^blob:/.test(f.url))), 'the blob worker is named as the caller: ' + JSON.stringify(calls.map((e) => e.caller)));
  const encd = ev.filter((e) => e.type === 'typed-text-encrypted');
  assert.deepEqual(encd.map((e) => byId.get(e.ref_event_id) && byId.get(e.ref_event_id).algorithm).sort(), ['AES-CBC', 'AES-GCM'], 'typed-text-encrypted for the two calls given typed text: ' + JSON.stringify(encd.map((e) => e.ref_event_id)));
  assert.ok(encd.every((e) => e.whole_value === true && e.value_length === SECRET.length && e.field_label === 'Password'), 'the whole value went into each: ' + JSON.stringify(encd));
  const sent = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), whole: e.whole_value, alg: (byId.get(e.encrypt_event_id) || {}).algorithm, enc: e.encoding }));
  assert.ok(sent.some((f) => f.at === '/hit/wa' && f.whole && f.alg === 'AES-GCM' && /base64/.test(f.enc)), 'the worker-sent AES-GCM output is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/wb' && f.whole && f.alg === 'AES-CBC' && /hex/.test(f.enc)), 'the AES-CBC output encrypted in a worker and sent by the page is found: ' + JSON.stringify(sent));
  assert.ok(!sent.some((f) => f.at === '/hit/neg'), 'the unrelated encryption is not reported: ' + JSON.stringify(sent));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typed text encrypted with Web Crypto in a worker, then sent', calls: calls.length, sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
