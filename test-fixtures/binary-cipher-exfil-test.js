'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed text encrypted with Web Crypto and sent as raw bytes. Previously, request bodies and binary socket frames were read as
// text only, so encrypted output sent as it came out of crypto.subtle.encrypt (an ArrayBuffer body, bytes after an IV, a binary
// WebSocket frame) was never found, and the journaled body text had lost the bytes it could not show. A made-up value is typed
// into a password field as a person types; the page then
//  1. encrypts it with AES-GCM and POSTs the output as the whole body, application/octet-stream (/hit/raw);
//  2. encrypts a JSON object holding it with AES-GCM and POSTs the 12-byte IV followed by the output (/hit/framed);
//  3. encrypts it with AES-CBC and sends one byte (a message type) followed by the output in a binary WebSocket frame (/ws);
//  4. encrypts unrelated text with AES-GCM and POSTs that output as the whole body (/hit/neg): nothing is reported for it.
// Expected: typed-secret-sent for 1, 2 and 3, each citing its encrypt event and naming raw bytes; none for 4. The exact bytes of
// each binary body are journaled (post_data_base64) and equal what the server received. No event holds the value. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const crypto = require('crypto'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Raw4-Binary@Out'; // made up

const PAGE = `<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<script>
function post(u, body) { return fetch(u, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: body }); }
function cat(a, b) { var x = new Uint8Array(a.byteLength + b.byteLength); x.set(new Uint8Array(a), 0); x.set(new Uint8Array(b), a.byteLength); return x; }
var want = ${SECRET.length};
var t = setInterval(function () { var v = document.getElementById('p').value; if (v.length < want) return; clearInterval(t);
  setTimeout(async function () {
    var enc = new TextEncoder(); var S = crypto.subtle;
    var k = await S.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    var iv1 = crypto.getRandomValues(new Uint8Array(12)); var c1 = await S.encrypt({ name: 'AES-GCM', iv: iv1 }, k, enc.encode(v));
    await post('/hit/raw', c1);
    var iv2 = crypto.getRandomValues(new Uint8Array(12)); var c2 = await S.encrypt({ name: 'AES-GCM', iv: iv2 }, k, enc.encode(JSON.stringify({ u: 'someone', p: v })));
    await post('/hit/framed', cat(iv2.buffer, c2));
    var kc = await S.generateKey({ name: 'AES-CBC', length: 128 }, false, ['encrypt']);
    var c3 = await S.encrypt({ name: 'AES-CBC', iv: crypto.getRandomValues(new Uint8Array(16)) }, kc, enc.encode(v));
    await new Promise(function (res) { var ws = new WebSocket('ws://' + location.host + '/ws'); ws.binaryType = 'arraybuffer'; ws.onopen = function () { ws.send(cat(new Uint8Array([7]).buffer, c3)); setTimeout(function () { ws.close(); res(); }, 400); }; ws.onerror = function () { res(); }; });
    var iv4 = crypto.getRandomValues(new Uint8Array(12)); var c4 = await S.encrypt({ name: 'AES-GCM', iv: iv4 }, k, enc.encode('an unrelated sentence that nobody typed here'));
    await post('/hit/neg', c4);
    await fetch('/done');
  }, 600);
}, 200);
</script></body></html>`;

// the bytes of the first data frame a client sent (masked, as browsers send them)
function frameBytes(buf) { if (buf.length < 2) return null; let len = buf[1] & 127; let o = 2; if (len === 126) { len = buf.readUInt16BE(2); o = 4; } else if (len === 127) return null; const mask = buf.subarray(o, o + 4); o += 4; if (buf.length < o + len) return null; const out = Buffer.alloc(len); for (let i = 0; i < len; i++) out[i] = buf[o + i] ^ mask[i % 4]; return { opcode: buf[0] & 15, payload: out }; }

function run() {
  return new Promise((resolve, reject) => {
    const hits = new Map(); let frame = null;
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url.split('?')[0], Buffer.concat(b)); s.end('ok'); }); return; }
      s.end('');
    });
    srv.on('upgrade', (q, sock) => {
      const key = q.headers['sec-websocket-key']; const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      sock.write('HTTP/1.1 101 Switching Protocols' + String.fromCharCode(13, 10) + 'Upgrade: websocket' + String.fromCharCode(13, 10) + 'Connection: Upgrade' + String.fromCharCode(13, 10) + 'Sec-WebSocket-Accept: ' + accept + String.fromCharCode(13, 10, 13, 10));
      let acc = Buffer.alloc(0); sock.on('data', (d) => { acc = Buffer.concat([acc, d]); if (!frame) { const f = frameBytes(acc); if (f && f.opcode === 2) frame = f.payload; } }); sock.on('error', () => {});
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'binary-cipher-exfil', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '7000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits, frame }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits, frame } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.ok(/typing a \d+-character test value into password field/.test(log), 'the driver typed into the password field: ' + log.slice(-1500));
  assert.deepEqual([...hits.keys()].sort(), ['/hit/framed', '/hit/neg', '/hit/raw'], 'the server got the three bodies');
  assert.ok(frame && frame.length > 16 && frame[0] === 7, 'the server got the binary frame');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  assert.ok(!text.includes(SECRET) && !text.includes(SECRET.slice(0, 9)), 'no event holds the typed value');
  // the exact bytes of each binary body are in the journal and equal what was received
  for (const p of ['/hit/raw', '/hit/framed', '/hit/neg']) {
    const r = ev.find((e) => e.type === 'network-request' && rel(e.url) === p); assert.ok(r, 'request journaled: ' + p);
    assert.ok(typeof r.post_data_base64 === 'string', p + ': the exact body bytes are journaled: ' + JSON.stringify({ base64: r.post_data_base64 === undefined ? 'absent' : 'present', status: r.upload_body_status }));
    assert.ok(Buffer.from(r.post_data_base64, 'base64').equals(hits.get(p)), p + ': the journaled bytes equal what the server received');
  }
  const calls = ev.filter((e) => e.type === 'web-crypto-encrypt'); assert.equal(calls.length, 4, 'four encrypt calls: ' + calls.length);
  const encd = ev.filter((e) => e.type === 'typed-text-encrypted'); assert.equal(encd.length, 3, 'three calls held typed text: ' + encd.length);
  const sent = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => { const r = byId.get(e.ref_event_id) || {}; return { at: r.type === 'websocket-frame-sent' ? 'ws-frame' : rel(r.url), whole: e.whole_value, alg: (byId.get(e.encrypt_event_id) || {}).algorithm, enc: e.encoding }; });
  assert.ok(sent.some((f) => f.at === '/hit/raw' && f.whole && f.alg === 'AES-GCM' && /raw bytes/.test(f.enc)), 'the raw AES-GCM body is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/framed' && f.whole && f.alg === 'AES-GCM' && /raw bytes/.test(f.enc)), 'the IV-prefixed AES-GCM body is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === 'ws-frame' && f.whole && f.alg === 'AES-CBC' && /raw bytes/.test(f.enc)), 'the binary WebSocket frame is found: ' + JSON.stringify(sent));
  assert.ok(!sent.some((f) => f.at === '/hit/neg'), 'the unrelated encryption is not reported: ' + JSON.stringify(sent));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typed text encrypted with Web Crypto, then sent as raw bytes', sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
