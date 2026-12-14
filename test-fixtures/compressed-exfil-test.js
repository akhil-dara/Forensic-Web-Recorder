'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A typed password sent in compressed shapes session-replay scripts use: an envelope (JSON header lines, then a zlib stream, sent
// as a Blob, which DevTools first gives as lossy text), a raw deflate body (CompressionStream('deflate-raw')), base64 text of gzip
// bytes inside JSON, and base64 of a zlib stream in a WebSocket text frame. Each is decoded, journaled as a derived event linked to
// the request or frame, and found; no event holds the value. Also LZ-string (the real lz-string 1.5.0, loaded from cdnjs, so this
// part needs the network): compressToBase64 in a form body, compressToEncodedURIComponent in a query string, compressToUTF16 as a
// beacon body and compress (raw UTF-16) in a JSON string. Otherwise loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const { WebSocketServer } = require('ws');
const hits = new Map(); const frames = [];
const PAGE = `<!doctype html><html><body><input type="password" id="pw" autocomplete="current-password">
<script src="https://cdnjs.cloudflare.com/ajax/libs/lz-string/1.5.0/lz-string.min.js"></script>
<script>
async function pack(fmt, text) { const s = new Blob([text]).stream().pipeThrough(new CompressionStream(fmt)); return new Uint8Array(await new Response(s).arrayBuffer()); }
function b64(u) { var bin = ''; for (var i = 0; i < u.length; i++) bin += String.fromCharCode(u[i]); return btoa(bin); }
var ws = new WebSocket('ws://' + location.host + '/ws');
var t = setInterval(async function () { var v = document.getElementById('pw').value; if (v.length < 20) return; clearInterval(t);
  var snap = JSON.stringify([{ type: 2, data: { node: { type: 0, childNodes: [{ type: 2, tagName: 'input', attributes: { type: 'password', value: v } }] } }, timestamp: Date.now() }]);
  var z = await pack('deflate', snap); var NL = String.fromCharCode(10);
  var head = JSON.stringify({ event_id: 'abc', sent_at: new Date().toISOString() }) + NL + JSON.stringify({ type: 'replay_recording', length: z.length + 17 }) + NL + JSON.stringify({ segment_id: 0 }) + NL;
  fetch('/hit/envelope', { method: 'POST', body: new Blob([head, z]) }); navigator.sendBeacon('/hit/beacon', new Blob([head, z]));
  fetch('/hit/raw', { method: 'POST', body: await pack('deflate-raw', snap) });
  fetch('/hit/b64raw', { method: 'POST', body: encodeURIComponent(b64(await pack('deflate-raw', snap + ' '.repeat(40) + JSON.stringify({ pad: 'The quick brown fox jumps over the lazy dog, and then once more for length.' })))) });
  fetch('/hit/b64gz', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ d: b64(await pack('gzip', snap)) }) });
  ws.send(JSON.stringify({ seg: b64(z) }));
  if (window.LZString) { fetch('/hit/lz', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(LZString.compressToBase64(snap)) + '&compression=lz64' }); new Image().src = '/hit/lzq?d=' + LZString.compressToEncodedURIComponent(snap);
    navigator.sendBeacon('/hit/lz16', LZString.compressToUTF16(snap)); fetch('/hit/lzraw', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ d: LZString.compress(snap) }) }); }
}, 200);
/* Once the whole value is typed (29 characters), a full snapshot with 1.2 MB of style text before the field: the value lies
   past the 1 MiB of decoded text the journal keeps (a snapshot holds the field as it is when taken; past 256 KiB only whole values count) */
var t2 = setInterval(async function () { var v = document.getElementById('pw').value; if (v.length < 29) return; clearInterval(t2);
  var css = ''; for (var i = 0; css.length < 1200000; i++) css += '.c' + i + '{color:#' + (100000 + i) + ';margin:' + (i % 9) + 'px}';
  fetch('/hit/big', { method: 'POST', body: await pack('gzip', JSON.stringify([{ type: 2, data: { node: { type: 0, childNodes: [{ type: 2, tagName: 'style', childNodes: [{ type: 3, textContent: css }] }, { type: 2, tagName: 'input', attributes: { type: 'password', value: v } }] } }, timestamp: Date.now() }])) });
}, 200);
</script></body></html>`;
const srv = http.createServer((q, s) => {
  if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
  if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url, Buffer.concat(b)); s.end('ok'); }); return; }
  s.end('');
});
const wss = new WebSocketServer({ server: srv, path: '/ws' }); wss.on('connection', (c) => c.on('message', (m) => frames.push(String(m))));
srv.listen(0, '127.0.0.1', () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'compressed-exfil-test', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '6000', FWR_LURE_TYPE: 'fwr.test.q7k2@example.invalid', FWR_LURE_TYPE_FIELD: 'password' };
  const root = path.join(__dirname, '..'); const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  child.on('exit', (code) => {
    srv.close(); wss.close();
    (async () => { try {
      assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      assert.ok(hits.has('/hit/lz'), 'lz-string 1.5.0 loaded from cdnjs and the page sent with it (this part needs the network)'); hits.delete('/hit/lz'); for (const k of [...hits.keys()]) if (k.startsWith('/hit/lzq')) hits.delete(k);
      assert.ok(hits.has('/hit/lz16') && hits.has('/hit/lzraw'), 'the UTF-16 forms were sent'); for (const k of ['/hit/lz16', '/hit/lzraw']) { assert.ok(!hits.get(k).includes('q7k2'), k + ': not readable as sent'); hits.delete(k); }
      assert.deepEqual([...hits.keys()].sort(), ['/hit/b64gz', '/hit/b64raw', '/hit/beacon', '/hit/big', '/hit/envelope', '/hit/raw'], 'the server got the six requests'); assert.equal(frames.length, 1, 'the server got the frame');
      for (const [u, b] of hits) assert.ok(!b.includes('q7k2'), u + ': the value is not readable in what was sent, only inside the compressed data');
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
      const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '');
      const env1 = ev.find((e) => e.type === 'network-request' && rel(e.url) === '/hit/envelope'); assert.ok(env1 && env1.post_data_base64, 'the envelope body, lossy as text, is journaled as its exact bytes');
      assert.ok(Buffer.from(env1.post_data_base64, 'base64').equals(hits.get('/hit/envelope')), 'those bytes are the bytes the server received');
      const found = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => { const ref = byId.get(e.ref_event_id) || {}; return rel(ref.url) + ' | ' + e.where; });
      const want = [['/hit/lz16', /^in lz-string-compressed text [(]its UTF-16 form[)] in the body$/], ['/hit/lzraw', /^in lz-string-compressed text [(]its UTF-16 form[)] in a JSON string in the body$/], ['/hit/envelope', /^in a zlib-compressed part of the body, after \d+ bytes of text$/], ['/hit/beacon', /^in a zlib-compressed part of the body, after \d+ bytes of text$/], ['/hit/raw', /^in the deflate-raw-compressed body$/], ['/hit/b64gz', /^in base64-encoded gzip-compressed data in the body$/], ['/hit/b64raw', /^in base64-encoded deflate-raw-compressed data in the body$/], ['/ws', /^in base64-encoded zlib-compressed data in a socket frame$/], ['/hit/lz', /^in base64-encoded lz-string-compressed data in the body$/], ['/hit/lzq?', /^in base64-encoded lz-string-compressed data in the address$/]];
      want.push(['/hit/big', /^in the gzip-compressed body \(read in full: the journal keeps the first 1 MiB of its decoded text, and the exact bytes sent\)$/]);
      for (const [u, re] of want) assert.ok(found.some((f) => (u.endsWith('?') ? f.startsWith(u) : f.startsWith(u + ' | ')) && re.test(f.split(' | ')[1])), u + ' found: ' + JSON.stringify(found));
      { const bigReq = ev.find((e) => e.type === 'network-request' && rel(e.url) === '/hit/big'); const bigDec = ev.find((e) => e.type === 'network-body-decoded' && e.request_id === bigReq.request_id);
        assert.ok(bigDec && bigDec.decoded_text_truncated === true && bigDec.decoded_text.length === 1048576 && !bigDec.decoded_text.includes('q7k2'), 'the journal keeps 1 MiB of the decoded text, without the value: the finding came from the whole text');
        assert.ok(!('decoded_text_full' in bigDec) && !text.includes('_full_text'), 'the whole text is not journaled'); }
      const lzq = ev.find((e) => e.type === 'network-body-decoded' && e.format === 'lz-string' && e.part === 'address'); assert.ok(lzq && lzq.checksum_verified === false && /gives back exactly/.test(lzq.note), 'the LZ-string part says what was checked');
      const raw = ev.find((e) => e.type === 'network-body-decoded' && e.format === 'deflate-raw'); assert.ok(raw && raw.checksum_verified === false && /no checksum/.test(raw.note), 'the raw deflate part says no checksum was checked');
      const decodedRefs = ev.filter((e) => /-decoded$/.test(e.type)).every((e) => byId.get(e.raw_event_id)); assert.ok(decodedRefs, 'each decoded part links to the request or frame it came from');
      assert.ok(!text.split(String.fromCharCode(10)).filter((l) => /typed-secret-sent/.test(l)).some((l) => l.includes('q7k2')), 'no finding holds the value');
      const M = require('../lib/case-model'); const obs = M.deriveObservations(M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }), ev); assert.ok(obs.length > 0, 'the model reads the case');
      const v = await verifyCase(dir); assert.equal(v.valid, true); if (!process.env.FWR_KEEP_LIVE_CASE) for (const p of [dir, dir + ".webcase.zip", dir + ".webcase.zip.sha256"]) fs.rmSync(p, { recursive: true, force: true }); // the case and its package
      console.log(JSON.stringify({ ok: true, test: 'typed text inside compressed replay-style payloads', findings: found.length }));
    } catch (e) { console.error(e); process.exitCode = 1; } })();
  });
});
