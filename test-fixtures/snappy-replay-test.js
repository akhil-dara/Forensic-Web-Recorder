'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A session recording sent Snappy-compressed. Dynatrace's session replay sends the page tree this way (seen on ulta.com:
// a line of numbers, then a Snappy block, application/octet-stream; about 150,000 characters of element names, attributes and text
// an upload, the fields set apart by control characters). Snappy has no signature, and the recorder decoded gzip, zlib, deflate,
// LZ-string and LZ-UTF8 only: nothing was decoded, so no page content was listed and typed text inside was not found.
// The page here records as such a script does: each input event's value as a record while it is typed, then the page tree (every
// element's number, name, attributes and parent; text nodes; an input's current value), all Snappy-compressed (a small packer in the
// page) after a line of numbers, and sends it
//  1. to another site (localhost, while the page is 127.0.0.1) as an octet-stream body (/hit/replay),
//  2. in a binary WebSocket frame,
//  3. and sends random bytes after the same line of numbers (/hit/neg).
// Because every record repeats the one before, the typed value is never in the bytes as sent: it is a back-reference and a letter.
// Expected: the body and the frame are decoded (format snappy, after N bytes of text, checksum_verified false); the typed password
// is found in what they decode to (typed-secret-sent), the findings not holding it; the decoded body counts as page content sent
// (data whose fields are page element names); nothing is decoded for /hit/neg. Loopback only; the value is made up.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const { WebSocketServer } = require('ws');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Snap7-Replay@Key'; // made up

const rows = []; for (let i = 0; i < 60; i++) rows.push('<li class="row row-' + (i % 5) + '"><span class="label">Account line ' + i + '</span> <div class="amount">with ordinary page text in it, line ' + i + '</div></li>');
const PAGE = `<!doctype html><html lang="en"><head><title>Accounts</title></head><body>
<header><nav><ul><li>Home</li><li>Accounts</li></ul></nav></header>
<main><section><h1>Sign in to see your accounts</h1><form><label for="p">Password</label><input id="p" type="password" name="password" aria-label="Password" style="width:300px"><button type="button">Sign in</button></form></section>
<section><ul>${rows.join('')}</ul></section></main><footer><span>Made-up page for a test</span></footer>
<script>
var C = String.fromCharCode;
function snappyPack(buf) { var out = []; var n = buf.length; while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n >>>= 7; } out.push(n); var table = new Map(); var i = 0; var lit = 0;
  function flush(end) { var s = lit; while (s < end) { var len = Math.min(end - s, 65536); if (len <= 60) out.push((len - 1) << 2); else if (len <= 256) out.push(60 << 2, len - 1); else out.push(61 << 2, (len - 1) & 255, (len - 1) >> 8); for (var k = 0; k < len; k++) out.push(buf[s + k]); s += len; } }
  while (i + 4 <= buf.length) { var key = buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16) | (buf[i + 3] << 24); var prev = table.get(key); table.set(key, i);
    if (prev !== undefined && i - prev <= 65535) { var len = 4; while (i + len < buf.length && buf[prev + len] === buf[i + len] && len < 64) len++; flush(i); var off = i - prev; if (len <= 11 && off < 2048) out.push(1 | ((len - 4) << 2) | ((off >> 8) << 5), off & 255); else out.push(((len - 1) << 2) | 2, off & 255, off >> 8); i += len; lit = i; } else i++; }
  flush(buf.length); return new Uint8Array(out); }
var records = ''; var seq = 5000; var p = document.getElementById('p');
p.addEventListener('input', function () { records += (seq++) + C(2) + '#input' + C(2) + C(5) + p.value + C(0x11) + '7' + C(1); });
function tree() { var ids = new Map(); var n = 0; var out = ''; var walk = function (node, parent) { var id = ++n; ids.set(node, id);
    if (node.nodeType === 3) { var t = node.nodeValue.trim(); if (t) out += id + C(2) + '#text' + C(2) + C(5) + t + C(0x11) + parent + C(1); return; }
    if (node.nodeType !== 1 || node.tagName === 'SCRIPT') return; out += id + C(2) + node.tagName.toLowerCase() + C(2); for (var a = 0; a < node.attributes.length; a++) out += C(6) + node.attributes[a].name + C(2) + node.attributes[a].value; if (node.tagName === 'INPUT') out += C(6) + 'value' + C(2) + node.value; out += C(0x11) + parent + C(1);
    for (var c = node.firstChild; c; c = c.nextSibling) walk(c, id); }; walk(document.documentElement, 0); return out; }
var ws = new WebSocket('ws://' + location.host + '/ws'); ws.binaryType = 'arraybuffer';
var other = location.protocol + '//localhost:' + location.port; var want = ${SECRET.length};
function join(head, bytes) { var h = new TextEncoder().encode(head); var all = new Uint8Array(h.length + bytes.length); all.set(h, 0); all.set(bytes, h.length); return all; }
var t = setInterval(async function () { if (p.value.length < want) return; clearInterval(t);
  var packed = snappyPack(new TextEncoder().encode(records + tree())); var head = '3,' + Date.now() + ',' + (Date.now() + 400) + ',7,0,1,6fe4664190660d01,2,153,';
  await fetch(other + '/hit/replay', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: join(head, packed) });
  ws.send(join(head, packed));
  var junk = new Uint8Array(4000); crypto.getRandomValues(junk); await fetch(other + '/hit/neg', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: join(head, junk) });
}, 200);
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = new Map(); const frames = [];
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { s.setHeader('access-control-allow-origin', '*'); s.setHeader('access-control-allow-headers', 'content-type'); if (q.method === 'OPTIONS') { s.statusCode = 204; return s.end(); } const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url.split('?')[0], Buffer.concat(b)); s.end('ok'); }); return; }
      s.end('');
    });
    const wss = new WebSocketServer({ server: srv, path: '/ws' }); wss.on('connection', (c) => c.on('message', (m) => frames.push(Buffer.from(m))));
    srv.listen(0, () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'snappy-replay', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '6000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { wss.close(); srv.close(); resolve({ code, log, hits, frames }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits, frames } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.deepEqual([...hits.keys()].sort(), ['/hit/neg', '/hit/replay'], 'the server got both requests: ' + log.slice(-800)); assert.equal(frames.length, 1, 'the server got the frame');
  const sent = hits.get('/hit/replay'); assert.ok(!sent.toString('latin1').includes(SECRET) && !sent.toString('latin1').includes(SECRET.slice(0, 12)), 'the value is not in the bytes as sent');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  const dec = ev.filter((e) => /-decoded$/.test(e.type)); const show = JSON.stringify(dec.map((e) => [e.type, rel(e.url), e.format, e.found_at, e.decoded, e.decoded_is_text, e.decoded_strings]));
  const body = dec.find((e) => e.type === 'network-body-decoded' && rel(e.url) === '/hit/replay');
  assert.ok(body && body.format === 'snappy' && body.found_at === 'after text' && body.decoded === true && body.checksum_verified === false && body.back_references >= 4 && body.compressed_offset > 20, 'the body is decoded as Snappy: ' + show);
  assert.ok(byId.get(body.raw_event_id) && rel(byId.get(body.raw_event_id).url) === '/hit/replay', 'and cites the request'); assert.match(body.note, /no checksum/);
  const frame = dec.find((e) => e.type === 'websocket-frame-decoded'); assert.ok(frame && frame.format === 'snappy' && frame.decoded === true, 'the binary frame is decoded: ' + show);
  assert.ok(!dec.some((e) => rel(e.url) === '/hit/neg' && e.format === 'snappy'), 'random bytes after the same line are not decoded: ' + show);
  const found = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), where: e.where, whole: e.whole_value, host: e.host }));
  assert.ok(found.some((f) => f.at === '/hit/replay' && f.whole && f.host === 'localhost' && /snappy-compressed part of the body, after \d+ bytes of text$/.test(f.where)), 'the typed password is found in the decoded body: ' + JSON.stringify(found));
  assert.ok(found.some((f) => f.at === '/ws' && /snappy-compressed part of a socket frame/.test(f.where)), 'and in the decoded frame: ' + JSON.stringify(found));
  assert.ok(!found.some((f) => f.at === '/hit/neg'), 'nothing for the random bytes');
  assert.ok(!text.split(String.fromCharCode(10)).filter((l) => /"type":"typed-/.test(l)).some((l) => l.includes(SECRET.slice(0, 9))), 'no finding holds the value (what the page sent, and what it decodes to, are kept as sent)');
  const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev;
  const pcs = M.deriveCaptureChannels(mod, es).page_content_sent.filter((p) => /hit\/replay/.test(p.url));
  assert.ok(pcs.some((p) => p.kind === 'element-names' && p.separated === true && p.host === 'localhost' && /snappy-compressed/.test(String(p.encoding)) && p.names.some((x) => x[0] === 'span')), 'the decoded body counts as page content sent: ' + JSON.stringify(M.deriveCaptureChannels(mod, es).page_content_sent.map((p) => [p.kind, p.host, p.where, p.encoding, p.separated])));
  const obs = M.deriveObservations(mod, es, M.extractIndicators(mod, es)).filter((o) => o.id === 'page-content-sent' && /fields are page element names/.test(o.title)); assert.ok(obs.length >= 1 && obs[0].weight === 'notable' && /span \d+ times/.test(obs[0].detail), 'the observation names the element names: ' + JSON.stringify(obs.map((o) => [o.title, o.detail.slice(0, 200)])));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'a session recording sent Snappy-compressed', found: found.length, back_references: body.back_references, decoded_bytes: body.decoded_bytes, live_page_findings: ev.filter((e) => /^page-(text|markup)-sent/.test(e.type)).length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
