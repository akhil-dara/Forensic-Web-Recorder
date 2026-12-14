'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Bytes of an answer whose transfer never ends are evidence too. A server that sends the status line, the headers and part of the
// body and then goes quiet leaves the page's script to give up (abort) or the recording to end first. Before this test the recorder
// kept the answer's headers and none of the bytes that had arrived. Now:
//   - a request the page aborts after bytes arrived keeps those bytes as a 'response-body-partial' artifact, marked aborted;
//   - a request still in transfer when the recording ends is stated ('network-open-at-finish') and its bytes so far are kept,
//     marked open-at-finish, or it is stated that they could not be read (never silence).
// Nothing partial is ever stored as a complete 'response-body'. The case verifies. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const A = 'fwr-partial-aborted-xhr-K4', B = 'fwr-partial-open-fetch-M9', C = 'fwr-partial-open-script-T3', D = 'fwr-partial-open-image-V7', E = 'fwr-partial-open-big-script-R5';
const pad = (mark, n) => '/*' + mark + '*/' + 'x'.repeat(n || 8000); // more than one network buffer, so bytes do reach the page
const hanging = new Set();
const srv = http.createServer((q, s) => {
  const part = (type, text) => { s.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); s.write(text); hanging.add(s); }; // never ended
  if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end('<!doctype html><html><body><h1>partial bodies</h1><img src="/open.gif" alt=""><script async src="/open.js"></script><script async src="/big.js"></script><script>'
    + 'var x = new XMLHttpRequest(); x.open("GET", "/cut.js"); x.send(); setTimeout(function () { x.abort(); }, 2500);'
    + 'fetch("/open.txt").then(function (r) { return r.text(); }).catch(function () {});'
    + '</script></body></html>'); }
  if (q.url === '/cut.js') return part('application/javascript; charset=UTF-8', pad(A));
  if (q.url === '/open.txt') return part('text/plain; charset=UTF-8', pad(B));
  if (q.url === '/open.js') return part('application/javascript', pad(C));
  if (q.url === '/big.js') return part('application/javascript', pad(E, 200000));
  if (q.url === '/open.gif') { s.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'no-store' }); s.write(Buffer.concat([Buffer.from('GIF89a'), Buffer.from(D), Buffer.alloc(8000, 1)])); hanging.add(s); return; }
  s.statusCode = 404; s.end('');
});
srv.listen(0, '127.0.0.1', () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'partial-body-test', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '1000', FWR_LURE_LOAD_MS: '9000' };
  const root = path.join(__dirname, '..'); const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  child.on('exit', (code) => {
    for (const s of hanging) { try { s.destroy(); } catch (_) { /* gone */ } } srv.close();
    (async () => { let dir = null; try {
      assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); const arts = manifest.artifacts || [];
      const idOf = (suffix) => { const r = ev.find((e) => e.type === 'network-request' && String(e.url || '').endsWith(suffix)); assert.ok(r, 'request journaled: ' + suffix); return r.request_id; };
      const about = (suffix) => { const id = idOf(suffix); return ev.filter((e) => e.request_id === id); };
      const bytesOf = (e) => { const a = arts.find((x) => x.artifact_id === e.artifact_id); assert.ok(a, 'artifact in the manifest'); assert.equal(a.kind, 'response-body-partial', 'kept under its own kind, never as a complete body'); return fs.readFileSync(path.join(dir, a.path)); };
      const summary = {};
      // the aborted request: bytes that arrived before the page gave up
      { const es = about('/cut.js'); const failed = es.find((e) => e.type === 'network-failed'); assert.ok(failed && failed.canceled, 'the page aborted the request');
        const p = es.find((e) => e.type === 'response-body-partial'); assert.ok(p, 'bytes of the aborted answer are kept: ' + JSON.stringify(es.map((e) => e.type)));
        assert.equal(p.transfer_state, 'aborted'); assert.equal(p.body_status, 'partial'); const raw = bytesOf(p); assert.ok(raw.toString('latin1').includes(A), 'the bytes that arrived'); assert.equal(raw.length, p.byte_length);
        assert.ok(!es.some((e) => e.type === 'response-body-captured'), 'not stored as a complete body'); summary['/cut.js'] = 'aborted, ' + raw.length + ' bytes kept'; }
      // those still in transfer when the recording ended. This engine reports nothing to DevTools for a script file whose transfer has not
      // ended (seen here with 8 KB and with 200 KB received): for those the recorder states that the browser reported no answer, claims
      // nothing about a body, and the bytes that arrived are in the case's NetLog (full mode), checked below.
      const netlog = fs.readFileSync(path.join(dir, 'netlog.json'), 'latin1');
      for (const [suffix, mark] of [['/open.txt', B], ['/open.js', C], ['/open.gif', D], ['/big.js', E]]) {
        const es = about(suffix); const open = es.find((e) => e.type === 'network-open-at-finish'); assert.ok(open, 'stated as still in transfer at the end: ' + suffix + ' ' + JSON.stringify(es.map((e) => e.type)));
        if (!open.response_started) { assert.ok(/[.]js$/.test(suffix), 'only script files go unreported by the browser: ' + suffix); assert.ok(netlog.includes(Buffer.from('/*' + mark + '*/').toString('base64').slice(0, 32)), 'the NetLog holds the bytes that arrived: ' + suffix); assert.ok(/NetLog/.test(open.note), 'the record points to the NetLog'); assert.equal(open.bytes_received, 0); assert.ok(/browser had reported no answer/.test(open.note), 'says what the browser reported, not what was on the wire'); assert.ok(!es.some((e) => /^(network-complete|response-body-)/.test(e.type)), 'nothing claimed about its body'); summary[suffix] = 'open at finish, no answer reported by the browser'; continue; }
        assert.ok(open.bytes_received >= 8000, 'bytes counted from the browser\'s own reports: ' + open.bytes_received);
        assert.ok(!es.some((e) => e.type === 'network-complete' || e.type === 'response-body-captured'), 'never shown as complete: ' + suffix);
        const p = es.find((e) => e.type === 'response-body-partial'); const u = es.find((e) => e.type === 'response-body-unavailable');
        assert.ok(p || u, 'the bytes are kept, or it is stated that they could not be read: ' + suffix);
        if (p) { assert.equal(p.transfer_state, 'open-at-finish'); const raw = bytesOf(p); assert.ok(raw.toString('latin1').includes(mark), 'the bytes that arrived: ' + suffix); summary[suffix] = 'open at finish, ' + raw.length + ' bytes kept'; }
        else { assert.ok(/transfer/.test(u.reason || ''), 'reason names the unfinished transfer'); summary[suffix] = 'open at finish, bytes not readable: ' + u.reason; }
      }
      assert.ok(Object.keys(summary).filter((k) => /bytes kept/.test(summary[k])).length >= 3, 'bytes are kept for the aborted request, the fetch and the image: ' + JSON.stringify(summary));
      assert.ok(!arts.some((a) => a.kind === 'response-body' && [A, B, C, D].some((mk) => fs.readFileSync(path.join(dir, a.path)).toString('latin1').includes(mk))), 'no partial bytes under the complete-body kind');
      // what reads the journal: counters, the viewer's embedded bodies, and the exports (which name the partial bytes and never place them as the body)
      const counters = (manifest.capture_health || {}).counters || {}; assert.equal(counters.response_bodies_partial, 3, 'counted: ' + JSON.stringify(counters)); assert.equal(counters.requests_open_at_finish, 4);
      const b64 = (mark) => Buffer.from('/*' + mark + '*/').toString('base64').slice(0, 32);
      const viewer = fs.readFileSync(path.join(dir, 'case-viewer.html'), 'latin1'); assert.ok(viewer.includes(b64(A)) && viewer.includes(b64(B)), 'the viewer holds the partial text to show it');
      const har = JSON.parse(fs.readFileSync(path.join(dir, 'traffic.har'), 'utf8')); const cut = har.log.entries.find((x) => String(x.request.url).endsWith('/cut.js')); assert.ok(cut, 'HAR entry for the aborted request');
      assert.ok(/bytes had arrived when the request ended/.test(cut._fwr.partialBody || ''), 'HAR names the partial bytes: ' + JSON.stringify(cut._fwr)); assert.ok(!cut.response.content.text, 'HAR does not present them as the body'); assert.ok(cut.response._error, 'HAR keeps the failure');
      const v = await verifyCase(dir); assert.equal(v.valid, true);
      console.log(JSON.stringify({ ok: true, test: 'bytes of answers whose transfer never ended', summary }));
    } catch (e) { console.error(e); process.exitCode = 1; } finally { if (dir && !process.env.FWR_KEEP_LIVE_CASE) for (const p of [dir, dir + '.webcase.zip', dir + '.webcase.zip.sha256']) fs.rmSync(p, { recursive: true, force: true }); } })();
  });
});
