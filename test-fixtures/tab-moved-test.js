'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A page that moves the tab to another site by its own script, with no click, is told as a step of the visit. Seen on
// 9 Dec 2026: a lure on a free host was 185 bytes, one script line that replaced the address with a kit on another site 0.7 s after
// load, and the case said nothing of it.
// Pages (loopback, made up): http://127.0.0.1:<port>/ is such a stub; its script replaces the address with
// http://localhost:<port>/kit (another host name, so another site to the model), which shows a line of text.
// Expected: the journal holds the browser's record of who asked (frame-requested-navigation, reason scriptInitiated) and the
// request's initiator; the finding "The page on 127.0.0.1 moved the tab to localhost by its own script, without a click", with the
// line of the stub's script; the case verifies. Loopback only.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
let port = 0;
const stub = () => ['<!DOCTYPE html>', '<html>', '<head>', '<meta charset="utf-8">', '<script>', 'window.location.replace("http://localhost:' + port + '/kit");', '</script>', '</head>', '<body>', 'Redirecting...', '</body>', '</html>'].join('\n');
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html; charset=utf-8'); if (q.url.split('?')[0] === '/kit') return s.end('<!doctype html><html><head><title>Arrived</title></head><body><p>The second page of a test.</p></body></html>'); s.end(stub()); });
srv.listen(0, () => {
  port = srv.address().port; const line = stub().split('\n').findIndex((l) => l.includes('location.replace')) + 1;
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'tab-moved', url: 'http://127.0.0.1:' + port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_DOWNLOADS: 'block', FWR_LURE_LOAD_MS: '5000' }; delete env.FWR_LURE_STEPS; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      const asked = ev.filter((e) => e.type === 'frame-requested-navigation' && /\/kit$/.test(e.url || '')); assert.ok(asked.length >= 1 && asked[0].reason === 'scriptInitiated' && /^http:\/\/127\.0\.0\.1:/.test(asked[0].page_url || ''), 'the browser’s record of who asked for the move: ' + JSON.stringify(ev.filter((e) => e.type === 'frame-requested-navigation').map((e) => [e.url, e.reason, e.page_url])));
      assert.ok(ev.some((e) => e.type === 'did-navigate' && /^http:\/\/localhost:\d+\/kit$/.test(e.url || '')), 'the tab arrived on the second site: ' + JSON.stringify(ev.filter((e) => e.type === 'did-navigate').map((e) => e.url)));
      const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev; const obs = M.deriveObservations(mod, es, M.extractIndicators(mod, es));
      const f = obs.find((o) => o.id === 'tab-moved-by-page'); assert.ok(f && f.weight === 'notable' && f.title === 'The page on 127.0.0.1 moved the tab to localhost by its own script, without a click', JSON.stringify(obs.map((o) => [o.id, o.title])));
      assert.ok(f.detail.indexOf('its script asked for http://localhost:' + port + '/kit (line ' + line + ' of http://127.0.0.1:' + port + '/); no click or key of the analyst came between.') > 0, f.detail);
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'a tab moved to another site by the page’s own script, told as a step of the visit', line: line }));
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
