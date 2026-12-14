'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Lure wording that is laid out in the page but cannot be seen is not "displayed text". A ClickFix kit on a clinic's site
// (12 Dec 2026) had its keyboard instructions in the page, unseen, from the start; they showed only after the fake check was pressed,
// and a reviewing analyst found the case calling them displayed ("The page tells the visitor ...") before anything was pressed.
// Page: visible harmless text; a box at full size but fully transparent holding ClickFix instructions (no check wording in them: a
// match names one passage of each kind of wording), made visible 3 s after load;
// a box pushed off the left of the page holding check wording, never shown. Expected: the instructions are journaled first as laid out
// but not visible, and again as displayed when they show; the check wording only as not visible. The case model says the check wording
// was not visible when read, and the instructions were shown. Loopback only; made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const PAGE = '<!doctype html><html><head><title>Clinic</title><style>#steps{position:fixed;left:20px;top:80px;width:420px;height:160px;opacity:0;background:#fff}#cap{position:absolute;left:-5000px;top:0;width:300px}</style></head><body>'
  + '<h1>Clinic</h1><p>Opening hours: Monday to Friday.</p>'
  + '<div id="steps">To finish: press &amp; hold Win + R, then press Ctrl + V and press Enter</div>'
  + '<div id="cap">Verify you are human by completing the action below.</div>'
  + '<script>setTimeout(function () { document.getElementById("steps").style.opacity = "1"; }, 3000);</script></body></html>';
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(PAGE); });
srv.listen(0, () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'lure-text-unseen', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '8000' }; delete env.FWR_LURE_STEPS; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      const lure = ev.filter((e) => e.type === 'lure-text-detected' && e.frame !== 'subframe'); const seen = (e) => !/not visible/.test(String(e.text_source || ''));
      const ins = lure.filter((e) => (e.families || []).includes('clickfix-instructions')); const cap = lure.filter((e) => (e.families || []).includes('fake-captcha'));
      assert.ok(ins.length >= 2 && !seen(ins[0]) && ins.some(seen), 'the instructions: first not visible, then displayed: ' + JSON.stringify(ins.map((e) => [e.event_sequence, e.text_source])));
      assert.ok(cap.length >= 1 && cap.every((e) => !seen(e)), 'the check wording off the page: only not visible: ' + JSON.stringify(cap.map((e) => e.text_source)));
      const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev;
      const obs = M.deriveObservations(mod, es, M.extractIndicators(mod, es));
      const oc = obs.find((o) => o.id === 'fake-captcha-lure'); assert.ok(oc && oc.hidden_only === true && /not visible when (it was|they were) read/.test(oc.detail), 'the check wording is said to be unseen: ' + JSON.stringify(oc));
      const oi = obs.find((o) => o.id === 'clickfix-instructions'); assert.ok(oi && !oi.hidden_only && typeof oi.shown_ms === 'number' && oi.shown_ms > oi.ms, 'the instructions are said to be shown, from when: ' + JSON.stringify(oi && { ms: oi.ms, shown_ms: oi.shown_ms, detail: oi.detail }));
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'lure wording laid out but not visible is not displayed text' }));
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
