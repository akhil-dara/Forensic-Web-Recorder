'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A request body sent as a stream. A page streams what was typed into its password field to a server with fetch and a
// ReadableStream body (duplex half), which Chromium sends only over HTTP/2 or later. DevTools reports no body for such a request
// (no postData, and getRequestPostData has none), so the case read as if nothing had been sent in it. The request is sent with no
// content-length, where an empty body is sent with content-length 0. Expected: request-body-streamed for that request, and an
// observation saying a body left that the recorder could not read; the server's copy shows the stream carried the typed value. The
// server uses the test-only expired certificate in test-fixtures/tls, allowed for this case through the analyst's control
// (FWR_LURE_ALLOW_CERT, journaled as analyst-certificate-exception). The page then streams the value a second time to the same
// server under another name (localhost), written key by key through a TransformStream's writer; what scripts put into streams is read in
// memory, and when a streamed body leaves, typed text found there is journaled as typed-text-in-streamed-body (a link by timing: the
// body itself is still not read). Expected for both requests, holding no value. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const http2 = require('http2'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..'); const tls = path.join(__dirname, 'tls');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Strm8-Test@Key'; // made up

const page = (target) => `<!doctype html><html><body style="font:16px sans-serif">
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<script>var sent = false; setInterval(async function () { var v = document.getElementById('p').value; if (sent || v.length < ${SECRET.length}) return;
  try { var enc = new TextEncoder(); var rs = new ReadableStream({ start: function (c) { c.enqueue(enc.encode(v)); c.close(); } }); var r = await fetch('${target}/up', { method: 'POST', body: rs, duplex: 'half', mode: 'cors' }); if (r.ok) { sent = true; document.title = 'streamed'; streamKeys(v); } } catch (e) { document.title = 'waiting: ' + e.message; } }, 700);
  async function streamKeys(v) { for (var k = 0; k < 20; k++) { try { var ts = new TransformStream(); var w = ts.writable.getWriter(); var go = fetch('${target.replace('127.0.0.1', 'localhost')}/keys', { method: 'POST', body: ts.readable, duplex: 'half', mode: 'cors' }); var enc = new TextEncoder(); for (var i = 0; i < v.length; i++) { await w.write(enc.encode(v[i])); await new Promise(function (r) { setTimeout(r, 30); }); } await w.close(); var r = await go; if (r.ok) { document.title = 'streamed twice'; return; } } catch (e) { document.title = 'keys waiting: ' + e.message; await new Promise(function (r) { setTimeout(r, 700); }); } } }</script>
</body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const got = [];
    const h2 = http2.createSecureServer({ key: fs.readFileSync(path.join(tls, 'expired-127.0.0.1-TEST-ONLY.key.pem')), cert: fs.readFileSync(path.join(tls, 'expired-127.0.0.1-TEST-ONLY.cert.pem')), allowHTTP1: true }, (req, res) => {
      res.setHeader('access-control-allow-origin', '*'); res.setHeader('access-control-allow-methods', 'POST'); res.setHeader('access-control-allow-headers', '*');
      if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
      let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => { got.push({ method: req.method, url: req.url, version: req.httpVersion, body, length: req.headers['content-length'] }); res.end('ok'); });
    });
    h2.listen(0, '127.0.0.1', () => {
      const target = 'https://127.0.0.1:' + h2.address().port;
      const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(q.url === '/' ? page(target) : ''); });
      srv.listen(0, '127.0.0.1', () => {
        const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'request-stream', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_ALLOW_CERT: target + ',' + target.replace('127.0.0.1', 'localhost'), FWR_LURE_AFTER_TYPE_MS: '7000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_NO_CLICK: '1' };
        const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
        child.on('exit', (code) => { srv.close(); h2.close(); resolve({ code, log, got, target }); });
        child.on('error', reject);
      });
    });
  });
}

(async () => {
  const { code, log, got, target } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.ok(/allowed the certificate of https:\/\/127\.0\.0\.1:\d+ for this case/.test(log), 'the runner allowed the test certificate: ' + log.slice(-1500));
  const up = got.find((g) => g.method === 'POST' && g.url === '/up'); assert.ok(up && up.version === '2.0' && up.body === SECRET && up.length === undefined, 'the server got the typed value in a streamed body over HTTP/2: ' + JSON.stringify(got));
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  assert.ok(ev.some((e) => e.type === 'analyst-certificate-exception'), 'the certificate exception is journaled');
  const req = ev.find((e) => e.type === 'network-request' && e.url === target + '/up' && e.method === 'POST'); assert.ok(req && !req.has_post_data && req.post_data === undefined, 'DevTools gave the request with no body: ' + JSON.stringify(req).slice(0, 400));
  const st = ev.filter((e) => e.type === 'request-body-streamed'); assert.ok(st.length >= 2 && st[0].url === target + '/up' && st[0].request_id === req.request_id && /could not read/.test(st[0].note), 'request-body-streamed for that request only: ' + JSON.stringify(st).slice(0, 600));
  const keys = got.find((g) => g.method === 'POST' && g.url === '/keys'); assert.ok(keys && keys.body === SECRET, 'the second server name got the value key by key in a streamed body: ' + JSON.stringify(got.map((g) => [g.method, g.url, g.body.length])));
  const ts = ev.filter((e) => e.type === 'typed-text-in-streamed-body'); for (const host of ['127.0.0.1', 'localhost']) assert.ok(ts.some((e) => e.host === host && e.whole_value === true && e.message_kept === false && /timing/.test(e.note || '')), 'typed text in the stream of the body to ' + host + ': ' + JSON.stringify(ts.map((e) => [e.host, e.whole_value, e.matched_chars])));
  assert.ok(ts.every((e) => !JSON.stringify(e).includes(SECRET.slice(0, 9))), 'no finding holds the value');
  const model = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mm.events || ev; const obs = model.deriveObservations(mm, es, model.extractIndicators(mm, es));
  const t2 = obs.find((x) => x.id === 'typed-text-in-streamed-body'); assert.ok(t2 && t2.weight === 'notable' && /^Text typed into "Password" was in what a script put into a stream as a streamed body left for (127\.0\.0\.1|localhost)/.test(t2.title) && /timing/.test(t2.detail), 'the case tells the typed text in the stream: ' + JSON.stringify(obs.map((x) => [x.id, x.weight, x.title])));
  const o = obs.find((x) => x.id === 'request-body-streamed' && / to 127\.0\.0\.1 /.test(x.title)); assert.ok(o && o.title === '1 request to 127.0.0.1 sent a streamed body the recorder could not read' && /what scripts put into streams on the page around that moment with typed text instead/.test(o.detail), 'the case tells it: ' + JSON.stringify(obs.map((x) => [x.id, x.weight, x.title])));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'a request body sent as a stream', weight: o.weight }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
