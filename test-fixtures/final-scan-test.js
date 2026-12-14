'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A last scan of displayed text in every frame, asked for by the recorder just before it leaves the pages at finish. Until
// now the last look at a frame was the scan the frame makes as it is left; by then it is no longer drawn (its text is read from its
// elements, hidden ones included), and an event sent while a frame is torn down does not always reach the journal. A lure in
// a frame that appears just before a case is finished depended on that.
// Page: a frame from another site (localhost, while the page is 127.0.0.1) showing check wording whose text reads differently each time
// it is read (a number that counts the reads), so every scan of it has new words to report: a scan that finds the words an earlier
// scan reported says nothing, which is right, and would leave this test with nothing to see.
// Expected: a finish-final-scan event for the tab, naming how many frames were asked, before finish-page-left; a lure-text-detected
// event from the frame marked scan_at "finish", before finish-page-left and of displayed text (no text_source); the case verifies.
// Loopback only; made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const FRAME = '<!doctype html><html><head><title>Check</title></head><body><p id="w">Verify you are human</p><script>var n = 0; Object.defineProperty(document.documentElement, "innerText", { get: function () { n += 1; return "Verify you are human " + n; } });</script></body></html>';
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); if (q.url === '/frame') return s.end(FRAME);
  s.end('<!doctype html><html><head><title>Shop</title></head><body><h1>Shop</h1><p>An ordinary page.</p><iframe src="http://localhost:' + srv.address().port + '/frame" width="420" height="120"></iframe></body></html>'); });
srv.listen(0, () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'final-scan', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '6000' }; delete env.FWR_LURE_STEPS; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 280000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      const left = ev.find((e) => e.type === 'finish-page-left'); assert.ok(left, 'the page was left at finish');
      const asked = ev.filter((e) => e.type === 'finish-final-scan'); assert.ok(asked.length === 1 && asked[0].frames_asked >= 2 && asked[0].event_sequence < left.event_sequence, 'the recorder asked the page and its frame for a last scan before leaving: ' + JSON.stringify(asked.map((e) => [e.frames_asked, e.event_sequence, left.event_sequence])));
      const lure = ev.filter((e) => e.type === 'lure-text-detected' && e.frame === 'subframe'); const fin = lure.filter((e) => e.scan_at === 'finish');
      assert.ok(fin.length >= 1 && fin.every((e) => e.event_sequence < left.event_sequence && e.text_source === 'displayed text' && /localhost/.test(e.origin || '') && (e.families || []).includes('fake-captcha')), 'the frame\u2019s displayed words at finish are in the journal before the page is left: ' + JSON.stringify(lure.map((e) => [e.scan_at || '', e.text_source || '', e.event_sequence, left.event_sequence]).slice(-6)));
      assert.ok(lure.every((e) => e.text_source === 'displayed text' || /no longer drawn/.test(e.text_source || '')), 'every event says how its text was read, also one that arrives after the leave has begun: ' + JSON.stringify(lure.filter((e) => e.event_sequence > left.event_sequence).map((e) => e.text_source)));
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'a last scan of every frame before the pages are left at finish', frame_events: lure.length, at_finish: fin.length }));
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
