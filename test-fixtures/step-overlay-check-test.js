'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A check box drawn over a long page is listed for the step runner. On a compromised shop (13 Dec 2026) a fake reCAPTCHA
// box (a <div role="checkbox"> in a fixed overlay at the end of the page) was neither in the state's list of things to press nor the
// box on top: the list kept the first eighty controls in page order, and links below the fold count as pressable, so the page's own
// links used up the places before the box. Controls on screen are now listed first.
// Page (loopback, made up): two hundred links, one per line, then a fixed overlay drawn after load with such a box; pressing it shows
// a block of steps. Expected: the state lists the box, pressing it by its ref shows the steps, the journal holds the press on it.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib'); const os = require('node:os');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const PAGE = '<!doctype html><html><head><title>A shop with a long menu</title><style>a{display:block;height:28px}#ov{position:fixed;inset:0;background:rgba(0,0,0,.4);display:none;align-items:center;justify-content:center}#w{background:#fff;padding:18px;border:1px solid #999;display:flex;gap:10px;align-items:center}#cb{width:24px;height:24px;border:2px solid #555}#steps{display:none;background:#fff;padding:12px;margin-top:8px}</style></head><body>'
  + Array.from({ length: 200 }, (_, i) => '<a href="/p' + i + '">Product ' + i + '</a>').join('')
  + '<div id="ov"><div><div id="w" role="checkbox" aria-checked="false" tabindex="0"><span id="cb"></span><label>I\u2019m not a robot</label></div><div id="steps">Verification Steps: 1. one 2. two</div></div></div>'
  + '<script>setTimeout(function () { document.getElementById("ov").style.display = "flex"; }, 1200); document.getElementById("w").addEventListener("click", function () { document.getElementById("steps").style.display = "block"; });</script></body></html>';
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(q.url === '/' ? PAGE : '<p>Another page</p>'); });
const waitFile = (f, ms) => new Promise((resolve) => { const t0 = Date.now(); const tick = () => { if (fs.existsSync(f)) return setTimeout(() => resolve(true), 200); if (Date.now() - t0 > ms) return resolve(false); setTimeout(tick, 250); }; tick(); });
srv.listen(0, async () => {
  const base = 'http://127.0.0.1:' + srv.address().port; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-stepov-')); const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-stepovout-'));
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'step-overlay-check', url: base + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '3000', FWR_LURE_STEP_DIR: dir, FWR_LURE_STEP_WAIT_MS: '90000', FWR_LURE_OUT: out, FWR_LURE_DOWNLOADS: 'block' }; delete env.FWR_LURE_STEPS;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 300000); const states = [];
  const driver = (async () => {
    const state = async (n) => { assert.ok(await waitFile(path.join(dir, 'state-' + n + '.json'), 90000), 'state ' + n + ' was written: ' + log.slice(-600)); const st = JSON.parse(fs.readFileSync(path.join(dir, 'state-' + n + '.json'), 'utf8')); states.push(st); return st; };
    const answer = (n, step) => fs.writeFileSync(path.join(dir, 'step-' + n + '.json'), JSON.stringify(step)); const main = (st) => st.frames.find((f) => f.main);
    let st = await state(1); const c1 = main(st).clickables; const box = c1.find((c) => /not a robot/i.test(c.text || ''));
    assert.ok(box && /^c\d+@0$/.test(box.ref), 'the check box over the page is listed: ' + JSON.stringify(c1.filter((c) => c.tag !== 'a').slice(0, 10)) + ' (' + c1.length + ' listed)');
    answer(1, { do: 'click', ref: box.ref }); st = await state(2); assert.ok(st.last_step.ok === true, 'pressing it by its ref worked: ' + JSON.stringify(st.last_step)); answer(2, { do: 'finish' });
  })().catch((e) => { console.error(e && e.stack || e); child.kill(); process.exit(1); });
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      await driver; assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000));
      const done = JSON.parse(fs.readFileSync(path.join(dir, 'done.json'), 'utf8')); const cdir = path.join(root, 'test-artifacts', 'live-cases', done.case_id); const ev = zlib.gunzipSync(fs.readFileSync(path.join(cdir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      assert.ok(ev.some((e) => e.type === 'click' && e.is_trusted === true && /#w\b|#cb\b|label/.test(String((e.target || {}).selector || ''))), 'the press on the box is in the journal: ' + JSON.stringify(ev.filter((e) => e.type === 'click').map((e) => (e.target || {}).selector)));
      const v = await verifyCase(cdir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'the step runner lists a check box drawn over a long page', states: states.length, case: done.case_id }));
      for (const d of [dir, out]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* a temp folder */ } }
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
