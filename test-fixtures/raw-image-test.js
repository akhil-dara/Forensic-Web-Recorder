'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A picture of the page sent as raw image bytes without an image content type. The case
// model recognised image data as base64 or URL-encoded text, or by an image/* content type on a request or a multipart part; the
// same PNG sent as application/octet-stream, with no content type, or in a binary WebSocket frame was not counted. The page here
// draws a 420x400 canvas with made-up card-like text, makes a PNG of it, and sends the bytes (a) by fetch as application/octet-stream,
// (b) by XHR as an ArrayBuffer with no content type, (c) in a binary WebSocket frame, (d) the control: by fetch as image/png.
// Expected: all four counted as page content sent (image, PNG), each saying how it was sent. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const { WebSocketServer } = require('ws');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const PAGE = `<!doctype html><html><body><canvas id="c" width="420" height="400"></canvas>
<script>
var cv = document.getElementById('c'); var g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 420, 400); g.fillStyle = '#123'; g.font = '20px sans-serif';
g.fillText('Card 4539 0000 0000 0000 (made up)', 20, 60); g.fillText('Name: Rowan Example', 20, 100); for (var i = 0; i < 30; i++) { g.fillStyle = 'hsl(' + (i * 12) + ',60%,50%)'; g.fillRect(20 + i * 12, 150 + (i % 7) * 20, 10, 10); }
var ws = new WebSocket('ws://' + location.host + '/ws'); ws.binaryType = 'arraybuffer';
window.addEventListener('load', function () { setTimeout(function () { cv.toBlob(async function (blob) { var buf = await blob.arrayBuffer();
  await fetch('/hit/oct', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: buf });
  await new Promise(function (res) { var x = new XMLHttpRequest(); x.open('POST', '/hit/raw'); x.onloadend = res; x.send(buf); });
  ws.send(buf);
  await fetch('/hit/typed', { method: 'POST', body: blob });
}, 'image/png'); }, 500); });
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = new Map(); const frames = [];
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url.split('?')[0], { body: Buffer.concat(b), type: q.headers['content-type'] || '' }); s.end('ok'); }); return; }
      s.end('');
    });
    const wss = new WebSocketServer({ server: srv, path: '/ws' }); wss.on('connection', (c) => c.on('message', (m, isBinary) => frames.push({ m: Buffer.from(m), isBinary })));
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'raw-image', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '5000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { wss.close(); srv.close(); resolve({ code, log, hits, frames }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits, frames } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.deepEqual([...hits.keys()].sort(), ['/hit/oct', '/hit/raw', '/hit/typed'], 'the server got the three requests');
  const png = (b) => b.slice(0, 8).toString('hex') === '89504e470d0a1a0a';
  assert.ok([...hits.values()].every((h) => png(h.body)) && frames.length === 1 && frames[0].isBinary && png(frames[0].m), 'each carried the PNG bytes');
  assert.ok(!/image/.test(hits.get('/hit/oct').type) && !/image/.test(hits.get('/hit/raw').type) && /image\/png/.test(hits.get('/hit/typed').type), 'only the control had an image content type: ' + JSON.stringify([...hits].map(([k, h]) => [k, h.type])));
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] });
  const pcs = M.deriveCaptureChannels(mod, mod.events || ev).page_content_sent.filter((p) => p.kind === 'image').map((p) => ({ at: String(p.url).replace(/^\w+:\/\/[^/]+/, ''), format: p.format, where: p.where, enc: p.encoding || '' }));
  const at = (u) => pcs.find((p) => p.at === u);
  for (const u of ['/hit/oct', '/hit/raw', '/hit/typed']) assert.ok(at(u) && at(u).format === 'PNG', u + ' counted as an image sent: ' + JSON.stringify(pcs));
  assert.ok(/no image content type|application\/octet-stream/.test(at('/hit/oct').enc) && /no image content type/.test(at('/hit/raw').enc), 'the untyped uploads say so: ' + JSON.stringify(pcs));
  assert.ok(pcs.some((p) => p.at === '/ws' && p.where === 'socket frame' && p.format === 'PNG'), 'the binary frame is counted: ' + JSON.stringify(pcs));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'raw image bytes sent without an image content type, and in a binary frame', images: pcs.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
