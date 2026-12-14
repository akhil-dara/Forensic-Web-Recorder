'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A token a page script wrote to localStorage, read back and sent to another site in a request header (Authorization: Bearer ...
// and a custom X-Device header), as a token-stealing script would. The page is on 127.0.0.1 and the receiving server on localhost (a
// different site); the server answers the CORS preflight so the real requests are sent. Each header is found and named, with the
// storage key, never the value. The same token sent to the page's own site is not reported. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const TOKEN = 'tk9Rq2Lm7Xp4Vw8Zb3Nc'; // made up
let got = 0; let port = 0;
const PAGE = () => `<!doctype html><html><body><p>stored token fixture</p><script>
localStorage.setItem('session_token', '${TOKEN}');
setTimeout(function () { var t = localStorage.getItem('session_token');
  fetch('http://localhost:${port}/hit/auth', { headers: { Authorization: 'Bearer ' + t } });
  fetch('http://localhost:${port}/hit/dev', { headers: { 'X-Device': t } });
  fetch('/hit/own', { headers: { 'X-Device': t } });
}, 1500);
</script></body></html>`;
const srv = http.createServer((q, s) => {
  if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE()); }
  s.setHeader('access-control-allow-origin', '*'); s.setHeader('access-control-allow-headers', 'authorization, x-device');
  if (q.method === 'OPTIONS') { s.statusCode = 204; return s.end(); }
  if (q.url.startsWith('/hit/')) { got += 1; return s.end('ok'); }
  s.end('');
});
srv.listen(0, '127.0.0.1', () => {
  port = srv.address().port;
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'stored-header-test', url: 'http://127.0.0.1:' + port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '8000' };
  const root = path.join(__dirname, '..'); const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  child.on('exit', (code) => {
    srv.close();
    (async () => { let dir = null; try {
      assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      assert.equal(got, 3, 'the server got the three requests');
      dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString(); const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
      const sent = ev.filter((e) => e.type === 'stored-value-sent').map((e) => ({ where: e.where, host: e.host, key: e.key }));
      assert.ok(sent.some((x) => x.where === 'in the Authorization request header' && x.host === 'localhost' && x.key === 'session_token'), 'the Authorization header: ' + JSON.stringify(sent));
      assert.ok(sent.some((x) => x.where === 'in the X-Device request header' && x.host === 'localhost'), 'the custom header');
      assert.ok(!sent.some((x) => x.host === '127.0.0.1'), 'the page’s own site is not reported');
      assert.ok(!text.split(String.fromCharCode(10)).filter((l) => /stored-value-sent/.test(l)).some((l) => l.includes(TOKEN)), 'no finding holds the value');
      const v = await verifyCase(dir); assert.equal(v.valid, true);
      console.log(JSON.stringify({ ok: true, test: 'a stored token sent to another site in request headers', findings: sent.length }));
    } catch (e) { console.error(e); process.exitCode = 1; } finally { if (dir && !process.env.FWR_KEEP_LIVE_CASE) for (const p of [dir, dir + '.webcase.zip', dir + '.webcase.zip.sha256']) fs.rmSync(p, { recursive: true, force: true }); } })();
  });
});
