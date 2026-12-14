'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Session-replay events packed as rrweb's packer does it (@rrweb/packer: pack(event) = strFromU8(zlibSync(strToU8(JSON.stringify(
// {...event, v: 'v1'}))), true), from fflate): each event is zlib-compressed and its bytes written one per character (U+0000 to
// U+00FF) in a string, and a batch is sent as JSON holding those strings. Previously, the body decoder read compressed data only
// as whole bodies, after lines of text, as base64 or as LZ-string, so a password typed on a page recorded this way was not found.
// The page here packs rrweb-shaped events with CompressionStream('deflate') (the same zlib format) and
//  1. sends a batch of 32 packed events in a JSON body (/hit/packed): 30 mouse moves, then a full snapshot of a page whose password
//     field holds the typed value, then an input event with it (the typed text is in the last two only),
//  2. sends one packed snapshot in a WebSocket text frame,
//  3. sends a batch of packed events without the value (/hit/neg),
//  4. sends the page serialized in a binary message format of its own, gzip-compressed (/hit/binary): element names as
//     length-prefixed strings (as OpenReplay's recorder sends the page on openreplay.com), the typed value as an attribute value.
// Expected: each body or frame is decoded (network-body-decoded / websocket-frame-decoded, found_at 'latin-1 text in JSON strings',
// every string counted in parts, the zlib checksum of each verified); typed-secret-sent for /hit/packed and the frame, not /hit/neg;
// the decoded batch counts as page content sent (a DOM tree); the binary body keeps its readable strings (decoded_strings), the value
// is found in them, and it counts as page content sent (element names); no event holds the value. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const { WebSocketServer } = require('ws');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Pack9-Rrweb@Key'; // made up

const PAGE = `<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<script>
async function z(text) { const s = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate')); return new Uint8Array(await new Response(s).arrayBuffer()); }
async function pack(ev) { const u = await z(JSON.stringify(Object.assign({}, ev, { v: 'v1' }))); let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return s; }
function snapshot(value) { const paras = []; for (let i = 0; i < 40; i++) paras.push({ type: 2, tagName: 'p', attributes: { class: 'row' }, childNodes: [{ type: 3, textContent: 'Account line ' + i + ' with ordinary page text', id: 100 + i }], id: 50 + i });
  return { type: 2, data: { node: { type: 0, childNodes: [{ type: 1, name: 'html', publicId: '', systemId: '', id: 2 }, { type: 2, tagName: 'html', attributes: {}, childNodes: [{ type: 2, tagName: 'body', attributes: {}, childNodes: paras.concat([{ type: 2, tagName: 'input', attributes: { type: 'password', name: 'password', value: value }, childNodes: [], id: 9 }]), id: 4 }], id: 3 }], id: 1 }, initialOffset: { left: 0, top: 0 } }, timestamp: Date.now() }; }
var ws = new WebSocket('ws://' + location.host + '/ws');
var want = ${SECRET.length};
var t = setInterval(async function () { var v = document.getElementById('p').value; if (v.length < want) return; clearInterval(t);
  var batch = []; for (var i = 0; i < 30; i++) batch.push(await pack({ type: 3, data: { source: 1, positions: [{ x: i * 3, y: i * 2, id: 4, timeOffset: -i }] }, timestamp: Date.now() }));
  batch.push(await pack(snapshot(v))); batch.push(await pack({ type: 3, data: { source: 5, text: v, isChecked: false, id: 9 }, timestamp: Date.now() }));
  await fetch('/hit/packed', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sid: 'abc', events: batch }) });
  ws.send(JSON.stringify([await pack(snapshot(v))]));
  var neg = []; for (var j = 0; j < 5; j++) neg.push(await pack({ type: 3, data: { source: 1, positions: [{ x: j, y: j, id: 4, timeOffset: 0 }] }, timestamp: Date.now() }));
  neg.push(await pack(snapshot('nothing typed here at all')));
  await fetch('/hit/neg', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sid: 'abc', events: neg }) });
  var msgs = []; var put = function (type, s) { var b = new TextEncoder().encode(s); msgs.push(type, b.length); for (var k = 0; k < b.length; k++) msgs.push(b[k]); };
  ['HTML', 'HEAD', 'BODY', 'HEADER', 'SECTION', 'FORM', 'LABEL', 'INPUT', 'BUTTON', 'FOOTER'].forEach(function (n, i) { put(11, n); msgs.push(i, 0); });
  for (var r = 0; r < 150; r++) { put(11, r % 2 ? 'SPAN' : 'DIV'); put(12, 'class'); put(13, 'row-' + r); }
  put(12, 'value'); put(13, v);
  var bs = new Blob([new Uint8Array(msgs)]).stream().pipeThrough(new CompressionStream('gzip')); var gzb = new Uint8Array(await new Response(bs).arrayBuffer());
  await fetch('/hit/binary', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: gzb });
}, 200);
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = new Map(); const frames = [];
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url.split('?')[0], Buffer.concat(b)); s.end('ok'); }); return; }
      s.end('');
    });
    const wss = new WebSocketServer({ server: srv, path: '/ws' }); wss.on('connection', (c) => c.on('message', (m) => frames.push(String(m))));
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'packed-replay', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '6000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { wss.close(); srv.close(); resolve({ code, log, hits, frames }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits, frames } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.ok(/typing a \d+-character test value into password field/.test(log), 'the driver typed into the password field: ' + log.slice(-1500));
  assert.deepEqual([...hits.keys()].sort(), ['/hit/binary', '/hit/neg', '/hit/packed'], 'the server got the three requests'); assert.equal(frames.length, 1, 'the server got the frame');
  for (const [u, b] of hits) assert.ok(!b.toString('latin1').includes(SECRET.slice(0, 9)), u + ': the value is not readable as sent');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  const dec = ev.filter((e) => /-decoded$/.test(e.type) && e.found_at === 'latin-1 text in JSON strings');
  const body = dec.find((e) => e.type === 'network-body-decoded' && rel(e.url) === '/hit/packed');
  assert.ok(body && body.format === 'zlib' && body.parts === 32 && body.checksum_verified === true && body.decoded === true, 'the batch is decoded, every packed string counted: ' + JSON.stringify(dec.map((e) => [e.type, rel(e.url), e.format, e.parts, e.checksum_verified])));
  assert.ok(dec.some((e) => e.type === 'websocket-frame-decoded' && e.parts === 1), 'the frame is decoded');
  assert.ok(dec.every((e) => byId.get(e.raw_event_id)), 'each decoded part links to the request or frame it came from');
  const found = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), where: e.where, whole: e.whole_value }));
  assert.ok(found.some((f) => f.at === '/hit/packed' && f.whole && /^in zlib-compressed data written one byte per character in 32 JSON strings in the body$/.test(f.where)), 'the value in the batch is found: ' + JSON.stringify(found));
  assert.ok(found.some((f) => f.at === '/ws' && /^in zlib-compressed data written one byte per character in a JSON string in a socket frame$/.test(f.where)), 'the value in the frame is found: ' + JSON.stringify(found));
  const bin = ev.find((e) => e.type === 'network-body-decoded' && rel(e.url) === '/hit/binary');
  assert.ok(bin && bin.format === 'gzip' && bin.decoded_is_text === false && bin.decoded_strings === true && bin.decoded_strings_count >= 400, 'the binary body keeps its readable strings: ' + JSON.stringify(bin && [bin.format, bin.decoded_is_text, bin.decoded_strings, bin.decoded_strings_count]));
  assert.ok(found.some((f) => f.at === '/hit/binary' && f.whole && f.where === 'in readable strings of the gzip-compressed body'), 'the value in the binary body is found: ' + JSON.stringify(found));
  assert.ok(!found.some((f) => f.at === '/hit/neg'), 'nothing is reported for the batch without the value: ' + JSON.stringify(found));
  assert.ok(!text.split(String.fromCharCode(10)).filter((l) => /typed-secret-sent/.test(l)).some((l) => l.includes(SECRET.slice(0, 9))), 'no finding holds the value');
  const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] });
  const pcs = M.deriveCaptureChannels(mod, mod.events || ev).page_content_sent.filter((p) => /packed/.test(p.url));
  assert.ok(pcs.some((p) => p.kind === 'dom-tree' && /zlib-compressed/.test(String(p.encoding))), 'the decoded batch counts as page content sent: ' + JSON.stringify(pcs.map((p) => [p.kind, p.encoding])));
  const binPc = M.deriveCaptureChannels(mod, mod.events || ev).page_content_sent.filter((p) => /binary/.test(p.url));
  assert.ok(binPc.some((p) => p.kind === 'element-names' && p.names.some((x) => x[0] === 'SPAN' && x[1] === 75) && /gzip-compressed/.test(String(p.encoding))), 'the binary body counts as page content sent, by its element names: ' + JSON.stringify(binPc));
  const obs = M.deriveObservations(mod, ev).filter((o) => o.id === 'page-content-sent' && /element names/.test(o.title)); assert.ok(obs.length === 1 && /DIV 75 times/.test(obs[0].detail), 'the observation names the element names: ' + JSON.stringify(obs.map((o) => [o.title, o.detail])));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typed text in rrweb-packed session-replay events', parts: body.parts, found: found.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
