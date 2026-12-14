'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed text sent in shapes the matcher must read:
//  - reversed before it is base64- or hex-encoded (the view that reads text backwards ran only on the payload as sent, not on text
//    decoded out of it): /hit/rb sends btoa(reverse(JSON {p:v})), /hit/rh sends hex(reverse(v)); /hit/br, reverse(btoa(v)), was
//    already found and is the control;
//  - gzip followed by other bytes (Node's gunzip refuses bytes after the stream, which a multipart body always has: its closing
//    boundary): /hit/mpgzip sends the gzipped JSON as a FormData file part, /hit/env sends a text line, the gzip stream and a newline;
//    /hit/mpzlib, the same part compressed with zlib (which ends where its stream ends), was already found and is the control;
//  - past the first 256 KiB of a body (the matcher read only the first 262,144 characters): /hit/pad sends JSON with 300,000
//    characters of filler first and the value last.
// Expected: typed-secret-sent, whole value, for every request; the gzip parts decoded with their checksum checked; no finding holds
// the value (the padded request carries it as written, and the decoded parts keep what was decompressed). Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Tail8-Encodings@Key'; // made up

const PAGE = `<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<script>
function rev(s) { return s.split('').reverse().join(''); }
function hex(s) { var u = new TextEncoder().encode(s); var o = ''; for (var i = 0; i < u.length; i++) o += ('0' + u[i].toString(16)).slice(-2); return o; }
function b64u(s) { var u = new TextEncoder().encode(s); var b = ''; for (var i = 0; i < u.length; i++) b += String.fromCharCode(u[i]); return btoa(b); }
async function z(fmt, text) { var s = new Blob([text]).stream().pipeThrough(new CompressionStream(fmt)); return new Uint8Array(await new Response(s).arrayBuffer()); }
function post(u, body, type) { var o = { method: 'POST', body: body }; if (type) o.headers = { 'content-type': type }; return fetch(u, o); }
var want = ${SECRET.length};
var t = setInterval(async function () { var v = document.getElementById('p').value; if (v.length < want) return; clearInterval(t);
  await post('/hit/rb', JSON.stringify({ d: b64u(rev(JSON.stringify({ u: 'someone', p: v }))) }), 'application/json');
  await fetch('/hit/rh?d=' + hex(rev(v)));
  await fetch('/hit/br?d=' + encodeURIComponent(rev(b64u(v))));
  var gz = await z('gzip', JSON.stringify({ p: v })); var fd = new FormData(); fd.append('f', new Blob([gz]), 'd.gz'); await post('/hit/mpgzip', fd);
  var zl = await z('deflate', JSON.stringify({ p: v })); var fd2 = new FormData(); fd2.append('f', new Blob([zl]), 'd.z'); await post('/hit/mpzlib', fd2);
  await post('/hit/env', new Blob(['v=1' + String.fromCharCode(10), gz, String.fromCharCode(10)]));
  await post('/hit/pad', JSON.stringify({ page: 'x'.repeat(300000), p: v }), 'application/json');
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
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'tail-encodings', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '6000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  const want = ['/hit/br', '/hit/env', '/hit/mpgzip', '/hit/mpzlib', '/hit/pad', '/hit/rb', '/hit/rh'];
  assert.deepEqual([...hits.keys()].sort(), want, 'the server got the seven requests');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  const sent = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), enc: e.encoding, where: e.where, whole: e.whole_value }));
  for (const u of want) assert.ok(sent.some((f) => f.at === u && f.whole), u + ': the whole value is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/rb' && /backwards/.test(f.enc) && /base64/.test(f.enc)), 'reversed then base64 is named: ' + JSON.stringify(sent.filter((f) => f.at === '/hit/rb')));
  assert.ok(sent.some((f) => f.at === '/hit/rh' && /backwards/.test(f.enc) && /hex/.test(f.enc)), 'reversed then hex is named');
  assert.ok(sent.some((f) => f.at === '/hit/pad' && /past the first 256 KiB/.test(f.enc)), 'the padded request says where: ' + JSON.stringify(sent.filter((f) => f.at === '/hit/pad')));
  const gzDec = ev.filter((e) => e.type === 'network-body-decoded' && e.format === 'gzip' && /mpgzip|env/.test(String(e.url)));
  assert.ok(gzDec.length >= 2 && gzDec.every((e) => e.decoded && e.checksum_verified === true && e.bytes_after_stream > 0), 'the gzip parts are decoded, checksum checked, the bytes after them counted: ' + JSON.stringify(gzDec.map((e) => [rel(e.url), e.found_at, e.checksum_verified, e.bytes_after_stream])));
  const holding = ev.filter((e) => JSON.stringify(e).includes(SECRET.slice(0, 10))).map((e) => e.type + ' ' + rel(e.url));
  assert.deepEqual(holding.filter((h) => !/^network-body-decoded /.test(h)), ['network-request /hit/pad'], 'besides the decoded parts (which keep what was decompressed from what was sent), only the padded request holds the value, as written: ' + JSON.stringify(holding));
  assert.ok(!ev.some((e) => e.type === 'typed-secret-sent' && JSON.stringify(e).includes(SECRET.slice(0, 10))), 'no finding holds the value');
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typed text reversed before encoding, gzipped in multipart, and past 256 KiB', sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
