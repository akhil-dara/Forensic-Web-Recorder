'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Paste-and-run steps drawn with each key in its own box are read from the screen. In a recording of 10 Dec 2026 a lure's
// dialog showed "1 Press [Windows key] + X  2 Press I  3 Press Ctrl + V  4 Press Enter", and the case said the steps were "in the
// markup, not on screen": the displayed text of such a dialog has every key on a line of its own, and the pattern looked for the keys
// of a step on one line.
// Page (loopback, made up): a dialog like it, shown from the start: each step a flex row, each key a box. Nothing is clicked, and
// the page puts nothing on the clipboard.
// Expected: a lure-text-detected event from the displayed text that names the instruction family; the finding for instructions on
// screen, and none that says "not on screen"; the case verifies. Loopback only.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const step = (n, keys) => '<li><div class="step-left"><span class="step-badge">' + n + '</span><span class="step-text">Press ' + keys.map((k) => '<b class="k">' + k + '</b>').join('<span class="plus">+</span>') + '</span></div></li>';
const PAGE = '<!doctype html><html><head><title>Checking your connection</title><style>body{font-family:sans-serif}.modal{width:520px;margin:40px auto;border:1px solid #888;padding:16px}.step-left,.step-text{display:flex;align-items:center;gap:8px}.k{display:inline-flex;padding:4px 10px;border:1px solid #666;border-radius:4px;background:#eee}ol{list-style:none;padding:0}li{margin:8px 0}</style></head><body>'
  + '<div class="modal"><h2>Human Verification</h2><p>Complete the steps below</p><p>Perform the steps on your keyboard</p><ol>' + step(1, ['Windows key', 'X']) + step(2, ['I']) + step(3, ['Ctrl', 'V']) + step(4, ['Enter']) + '</ol><p class="id">9807f30cefb52fa9</p></div></body></html>';
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html; charset=utf-8'); s.end(PAGE); });
srv.listen(0, () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'keys-in-boxes', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_DOWNLOADS: 'block', FWR_LURE_LOAD_MS: '5000' }; delete env.FWR_LURE_STEPS; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      const shown = ev.filter((e) => e.type === 'lure-text-detected' && (e.families || []).includes('clickfix-instructions')); assert.ok(shown.length >= 1 && shown[0].text_source === 'displayed text', 'the steps are read from the displayed text: ' + JSON.stringify(ev.filter((e) => /lure-text/.test(e.type)).map((e) => [e.type, e.families, e.text_source])));
      const hit = (shown[0].matches || []).find((x) => x.family === 'clickfix-instructions'); assert.ok(hit && /Ctrl \+ V/.test(hit.text) && /Enter/.test(hit.text), 'with the words of the steps: ' + JSON.stringify(hit));
      const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev; const obs = M.deriveObservations(mod, es, M.extractIndicators(mod, es));
      assert.ok(obs.some((o) => o.id === 'clickfix-instructions') && !obs.some((o) => /not on screen/.test(o.title)), 'the case says the steps were on screen: ' + JSON.stringify(obs.filter((o) => /clickfix/.test(o.id)).map((o) => [o.id, o.title])));
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'paste-and-run steps drawn with each key in its own box are read from the screen', text: hit.text }));
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
