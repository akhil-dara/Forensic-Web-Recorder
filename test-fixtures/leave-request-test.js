'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A page that leaves itself for another site and sends data from pagehide (fetch keepalive to another site, and sendBeacon): the
// DevTools target gives no network event for either, so the recorder journals them from the case session's network layer
// (app/request-backstop.js). Since the recorder keeps a frame across a navigation that stays in its process, a page that
// goes to another page of its own site, or is left at finish, has these requests from DevTools (test-fixtures/leave-devtools-test.js);
// a move to another site still gets a new process, which is the case here (the page is on 127.0.0.1 and goes to localhost).
// Runs the real recorder (tools/live-lure-run.js) against a loopback page, types a made-up password, and checks:
// both requests are journaled with their bodies and their tab, the typed-secret finding cites the request and does not hold the
// value, and the case verifies. Loopback only; the value is made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const VALUE = 'fwr.test.q7k2@example.invalid';
const hits = [];
const srv = http.createServer((q, s) => {
  if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(('<!doctype html><html><body><p>leaving</p><input type="password" id="pw" autocomplete="current-password"><script>var P=PORT;addEventListener("pagehide",function(){fetch("http://localhost:"+P+"/hit/keepalive?k=1",{method:"POST",body:"pw="+encodeURIComponent(document.getElementById("pw").value),keepalive:true,mode:"no-cors"});navigator.sendBeacon("/hit/beacon?k=2","b=1");});var t=setInterval(function(){if(document.getElementById("pw").value.length>=20){clearInterval(t);setTimeout(function(){location.href="http://localhost:"+P+"/next"},1500);}},200);setTimeout(function(){clearInterval(t);location.href="http://localhost:"+P+"/next"},60000);</script></body></html>').replace('PORT', String(srv.address().port))); }
  if (q.url.startsWith('/hit/')) { let body = ''; q.on('data', (d) => { body += d; }); q.on('end', () => { hits.push({ path: q.url.split('?')[0], body }); s.end('ok'); }); return; }
  s.setHeader('content-type', 'text/html'); s.end('<p>next page</p>');
});
srv.listen(0, '127.0.0.1', () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'leave-request-test', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '6000', FWR_LURE_TYPE: VALUE, FWR_LURE_TYPE_FIELD: 'password' };
  const bin = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
  const child = spawn(fs.existsSync(bin) ? bin : require('electron'), [path.join(__dirname, '..', 'tools', 'live-lure-run.js')], { env, cwd: path.join(__dirname, '..') });
  let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000));
      const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const dir = path.join(__dirname, '..', 'test-artifacts', 'live-cases', m[1]);
      const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      assert.deepEqual(hits.map((h) => h.path).sort(), ['/hit/beacon', '/hit/keepalive'], 'the server got both requests');
      assert.equal(hits.find((h) => h.path === '/hit/keepalive').body, 'pw=' + encodeURIComponent(VALUE));
      const sent = (p) => ev.find((e) => e.type === 'network-request' && new RegExp(p).test(e.url || ''));
      const keep = sent('/hit/keepalive'); const beacon = sent('/hit/beacon');
      for (const [e, body] of [[keep, 'pw=' + encodeURIComponent(VALUE)], [beacon, 'b=1']]) {
        assert.ok(e, 'journaled'); assert.equal(e.source_id, 'session.webrequest'); assert.equal(e.devtools_event, false); assert.equal(e.method, 'POST'); assert.equal(e.post_data, body, 'the body is journaled as sent');
        assert.match(e.tab_id, /^TAB-/, 'the tab is named: ' + e.tab_attribution); assert.ok(e.sent_utc && (e.webrequest_status_code === 200 || typeof e.webrequest_error === 'string'), 'an outcome is recorded'); /* a beacon cut off by the navigation can end net::ERR_ABORTED although the server got it */
      }
      const f = ev.filter((e) => e.type === 'typed-secret-sent' && e.ref_event_id === keep.event_id);
      assert.ok(f.length >= 1, 'the typed password is found in the request sent on pagehide');
      assert.ok(f.every((x) => !JSON.stringify(x).includes('q7k2')), 'the finding does not hold the value');
      const v = await verifyCase(dir); assert.equal(v.valid, true, JSON.stringify(v.issues)); assert.equal(v.sealed, true);
      if (!process.env.FWR_KEEP_LIVE_CASE) for (const p of [dir, dir + ".webcase.zip", dir + ".webcase.zip.sha256"]) fs.rmSync(p, { recursive: true, force: true }); // the case and its package
      console.log(JSON.stringify({ ok: true, test: 'requests sent as a page is left', findings: f.length }));
    } catch (e) { console.error(e); process.exitCode = 1; }
  });
});
