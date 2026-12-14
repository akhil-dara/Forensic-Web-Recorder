'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Request bodies given as a Blob, and an empty beacon. In the saved cases 1,076 requests in 319 cases were journaled as
// captured-text with an empty body although DevTools said they had a body (has_post_data), most of them beacons; whether that hid bytes was
// checked here. It did not: a Blob body sent by fetch, sendBeacon or XMLHttpRequest while the page is open is journaled with its bytes,
// and a beacon sent with no data is journaled exactly so (has_post_data true, one entry, an empty body) while the server receives an empty
// body. Expected: the bytes the server received are in the journal for each Blob body, never an empty captured-text body; the typed
// password is found in each; a plain-text body and the empty beacon are journaled as before. Loopback only; the value is made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const VALUE = 'Fwr.Blob6-Body@Pw.x9'; const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const hits = [];
const PAGE = '<!doctype html><html><body><h1>Sign in</h1><input type="password" id="pw" name="password" aria-label="Password"><script>'
  + 'var sent = false; document.getElementById("pw").addEventListener("input", function (e) { var v = e.target.value; if (sent || v.length < ' + VALUE.length + ') return; sent = true;'
  + ' fetch("/hit/fetch-blob", { method: "POST", body: new Blob(["pw=" + v], { type: "application/octet-stream" }) });'
  + ' navigator.sendBeacon("/hit/beacon-blob", new Blob(["pw=" + v], { type: "text/plain" }));'
  + ' var x = new XMLHttpRequest(); x.open("POST", "/hit/xhr-blob"); x.setRequestHeader("Content-Type", "application/octet-stream"); x.send(new Blob(["pw=" + v]));'
  + ' fetch("/hit/fetch-text", { method: "POST", body: "pw=" + v });'
  + ' navigator.sendBeacon("/hit/beacon-empty"); });</script></body></html>';
const srv = http.createServer((q, s) => {
  if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
  if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.push({ path: q.url.split('?')[0], body: Buffer.concat(b).toString('utf8') }); s.end('ok'); }); return; }
  s.end('');
});
srv.listen(0, () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'blob-body', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '4000', FWR_LURE_TYPE: VALUE, FWR_LURE_TYPE_FIELD: 'password' };
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const got = (p) => hits.find((h) => h.path === p);
      for (const p of ['/hit/fetch-blob', '/hit/beacon-blob', '/hit/xhr-blob', '/hit/fetch-text']) assert.ok(got(p) && got(p).body === 'pw=' + VALUE, p + ' reached the server with its body: ' + JSON.stringify(got(p)));
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
      const ev = text.split('\n').filter(Boolean).map(JSON.parse); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
      const bodyOf = (e) => (e.post_data_base64 ? Buffer.from(e.post_data_base64, 'base64').toString('utf8') : typeof e.post_data === 'string' ? e.post_data : undefined);
      for (const p of ['/hit/fetch-blob', '/hit/beacon-blob', '/hit/xhr-blob']) {
        const dt = ev.filter((e) => e.type === 'network-request' && e.source_id === 'cdp.network' && rel(e.url) === p);
        const said = dt.filter((e) => e.upload_body_status === 'captured-text' && bodyOf(e) === ''); assert.equal(said.length, 0, p + ': never journaled as captured with an empty body: ' + JSON.stringify(said.map((e) => [e.upload_body_status, e.post_data_entries])));
        const ids = new Set(dt.map((e) => e.event_id)); const layer = ev.filter((e) => e.type === 'network-request' && e.source_id === 'session.webrequest' && rel(e.url) === p && (!e.body_for_event_id || ids.has(e.body_for_event_id)));
        const bodies = dt.concat(layer).map(bodyOf).filter((b) => typeof b === 'string' && b.length);
        assert.ok(bodies.includes('pw=' + VALUE.replace(/./g, (c) => c)), p + ': the journal holds the bytes the server received: ' + JSON.stringify({ devtools: dt.map((e) => [e.upload_body_status, bodyOf(e) === undefined ? 'none' : bodyOf(e).length]), layer: layer.map((e) => [e.body_for_event_id ? 'linked' : 'own', (bodyOf(e) || '').length]) }));
        if (dt.length && !dt.some((e) => bodyOf(e) === 'pw=' + VALUE)) assert.ok(dt.every((e) => e.upload_body_status === 'unavailable-to-cdp'), p + ': a DevTools event without the bytes says the body was unavailable to it');
      }
      const emp = ev.find((e) => e.type === 'network-request' && e.source_id === 'cdp.network' && rel(e.url) === '/hit/beacon-empty'); assert.ok(got('/hit/beacon-empty') && got('/hit/beacon-empty').body === '' && emp && emp.post_data === '' && !emp.post_data_base64, 'a beacon with no data: the server got an empty body and the journal says so: ' + JSON.stringify(emp && [emp.has_post_data, emp.upload_body_status, emp.post_data_entries]));
      const txt = ev.find((e) => e.type === 'network-request' && e.source_id === 'cdp.network' && rel(e.url) === '/hit/fetch-text'); assert.ok(txt && txt.upload_body_status === 'captured-text' && txt.post_data === 'pw=' + VALUE, 'a plain-text body is captured as before');
      const found = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => rel((ev.find((x) => x.event_id === e.ref_event_id) || {}).url));
      for (const p of ['/hit/fetch-blob', '/hit/beacon-blob', '/hit/xhr-blob', '/hit/fetch-text']) assert.ok(found.includes(p), p + ': the typed password found in it: ' + JSON.stringify(found));
      assert.ok(!text.split('\n').filter((l) => /typed-secret-sent/.test(l)).some((l) => l.includes(VALUE)), 'no finding holds the value');
      const v = await verifyCase(dir); assert.equal(v.valid, true);
      if (!process.env.FWR_KEEP_LIVE_CASE) for (const p of [dir, dir + '.webcase.zip', dir + '.webcase.zip.sha256']) fs.rmSync(p, { recursive: true, force: true });
      console.log(JSON.stringify({ ok: true, test: 'a Blob request body is journaled with its bytes, never as an empty capture' }));
    } catch (e) { console.error(e); process.exitCode = 1; }
  });
});
