'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Lure wording that is only in a page's script source is not text the page displays. A real case (a fishing-charter site with
// a video player in a frame from a video site, left at finish) was reported as "Fake Google window drawn inside ..." (high): the evidence
// was the player frame's own script data, which holds the address of the provider's sign-in page. The in-page text scan runs once more as
// a page is left, and a frame that is no longer drawn then gives its whole text content, scripts included, as its text.
// Page: harmless visible text, a script holding ClickFix wording in a string, and a frame from another site (localhost, while the page is
// 127.0.0.1) with harmless visible text and a script holding a sign-in address of a provider and ClickFix wording.
// Expected: nothing from script source, at any time: no fake-window and no ClickFix event or finding. The frame also holds check
// wording in an element (kept hidden here, so no scan while the frame is drawn reports it). As the frame is left it is no longer drawn,
// and its text is then read from its elements only, never from script or style source: one event, after finish-page-left, marked
// with text_source, and a finding that says how the words were read. This is the path that reports a lure in a frame that appears just
// before a case is finished, which the first form change had closed. Loopback only; made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const WORDS = 'To verify you are human: press & hold Win + R, then press Ctrl + V and press Enter';
const FRAME = '<!doctype html><html><head><title>Player</title><style>.x{color:#123}</style></head><body><p>A video about fishing</p><div style="display:none">Verify you are human. Cloudflare Ray ID: 1234567890abcdef</div><script>var ytcfg = {"webCommandMetadata":{"url":"https://accounts.google.com/ServiceLogin?service=youtube&uilel=3"},"hint":' + JSON.stringify(WORDS) + '};</script></body></html>';
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html');
  if (q.url === '/frame') return s.end(FRAME);
  s.end('<!doctype html><html><head><title>Fishing charters</title></head><body><h1>Fishing charters</h1><p>Book a day on the water.</p><iframe src="http://localhost:' + srv.address().port + '/frame" width="420" height="160"></iframe><script>var cfg = {"hint":' + JSON.stringify(WORDS) + '};</script></body></html>'); });
srv.listen(0, () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'lure-text-unrendered', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '6000' }; delete env.FWR_LURE_STEPS; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      assert.ok(ev.some((e) => e.type === 'finish-page-left'), 'the page was left at finish'); assert.ok(ev.some((e) => e.type === 'network-request' && /localhost:\d+\/frame$/.test(e.url || '')), 'the frame from the other site was loaded');
      const lure = ev.filter((e) => e.type === 'lure-text-detected');
      const fams = lure.flatMap((e) => e.families || []); assert.ok(!fams.includes('fake-browser-window') && !fams.includes('clickfix-instructions'), 'wording that is only in script source is not reported as text of the page: ' + JSON.stringify(lure.map((e) => [e.frame, e.origin, e.text_length, e.page_url, (e.matches || []).map((x) => x.family + ': ' + x.text.slice(0, 60))])));
      // An event sent while a frame is being torn down does not always arrive (the path to the journal is not synchronous), so its arrival is not required here; when it arrives it must be the frame's, after the leave, marked, and of element text only.
      const left = ev.find((e) => e.type === 'finish-page-left'); assert.ok(lure.length === 0 || lure.length === 1 && lure[0].frame === 'subframe' && /localhost/.test(lure[0].origin || '') && fams.includes('fake-captcha') && lure[0].event_sequence > left.event_sequence && /no longer drawn/.test(lure[0].text_source || '') && lure[0].text_length < 400, 'the frame\u2019s element text is read as it is left, and the event says so: ' + JSON.stringify(lure.map((e) => [e.frame, e.families, e.text_source, e.text_length])));
      const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev;
      const obs = M.deriveObservations(mod, es, M.extractIndicators(mod, es)); assert.ok(!obs.some((o) => /browser-in-the-browser|clickfix-instructions/.test(o.id)), JSON.stringify(obs.map((o) => o.id)));
      const cap = obs.find((o) => o.id === 'fake-captcha-lure'); assert.ok(!lure.length && !cap || cap && /in a frame from localhost/.test(cap.title) && /as the page was left at finish/.test(cap.detail) && /whether they were on screen is not shown/.test(cap.detail), 'the finding says how the words were read: ' + JSON.stringify(cap && [cap.title, cap.detail]));
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'lure wording only in script source is not text of the page, also as a frame is left', element_text_event_arrived: lure.length === 1 }));
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
