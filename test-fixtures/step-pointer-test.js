'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// The step-by-step runner lists things to press that are not links or buttons. On a real site (10 Dec 2026) the search
// control was a <div> holding an icon, with its click handler added by script: it was not in the state's list of things to click,
// the list's eighty places were taken by the page's links, and whoever drove the tab could only guess a point in the picture (the
// guess opened a sign-in prompt instead).
// Page (loopback, made up): eighty-five ordinary links, then such a <div> (pointer cursor, an icon, no text, a handler added by
// script) that shows a search field when pressed.
// Expected: the first state lists the control after the links, marked `pointer`, described by its class and icon since it has no
// text; pressing it by its ref shows the field; the marker text is typed into it; the journal holds the typed text; the case verifies.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib'); const os = require('node:os');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const MARK = 'blue kettle 42';
const PAGE = '<!doctype html><html><head><title>A site with many links</title><style>a{display:inline-block;margin:2px;font-size:11px}.header-menu__search{cursor:pointer;width:32px;height:32px;display:inline-block;background:#ddd}.header-menu__search svg{width:24px;height:24px}#box{display:none}.top-bar__search-button,.decor-shape{width:40px;height:40px;display:inline-block;background:#eee}</style></head><body>'
  + '<nav>' + Array.from({ length: 85 }, (_, i) => '<a href="/p' + i + '">Link ' + i + '</a>').join(' ') + '</nav>'
  + '<div class="header-menu__item header-menu__search"><svg xmlns="http://www.w3.org/2000/svg" class="icon icon--search_m" viewBox="0 0 24 24"><use href="#icon--search_m"></use><circle cx="10" cy="10" r="6" fill="none" stroke="black"></circle></svg></div>'
  + '<div class="top-bar__item top-bar__search-button"><svg xmlns="http://www.w3.org/2000/svg" class="icon" viewBox="0 0 24 24"><use href="#icon--find"></use><circle cx="12" cy="12" r="5"></circle></svg></div><div class="decor-shape"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"></circle></svg></div>'
  + '<div id="box"><input type="search" name="q" placeholder="Search the site"></div>'
  + '<script>document.querySelector(".header-menu__search").addEventListener("click", function () { document.getElementById("box").style.display = "block"; document.querySelector("input[name=q]").focus(); });</script></body></html>';
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(q.url === '/' ? PAGE : '<p>Another page</p>'); });
const waitFile = (f, ms) => new Promise((resolve) => { const t0 = Date.now(); const tick = () => { if (fs.existsSync(f)) return setTimeout(() => resolve(true), 200); if (Date.now() - t0 > ms) return resolve(false); setTimeout(tick, 250); }; tick(); });
srv.listen(0, async () => {
  const base = 'http://127.0.0.1:' + srv.address().port; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-steppt-')); const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-stepptout-'));
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'step-pointer', url: base + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '2500', FWR_LURE_STEP_DIR: dir, FWR_LURE_STEP_WAIT_MS: '90000', FWR_LURE_OUT: out, FWR_LURE_DOWNLOADS: 'block' }; delete env.FWR_LURE_STEPS;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 300000); const states = [];
  const driver = (async () => {
    const state = async (n) => { assert.ok(await waitFile(path.join(dir, 'state-' + n + '.json'), 90000), 'state ' + n + ' was written: ' + log.slice(-600)); const st = JSON.parse(fs.readFileSync(path.join(dir, 'state-' + n + '.json'), 'utf8')); states.push(st); return st; };
    const answer = (n, step) => fs.writeFileSync(path.join(dir, 'step-' + n + '.json'), JSON.stringify(step)); const main = (st) => st.frames.find((f) => f.main);
    let st = await state(1); const c1 = main(st).clickables; const ptr = c1.filter((c) => c.pointer === true);
    assert.ok(ptr.length === 2 && ptr[0].tag === 'div' && /^\[no text; class header-menu__item header-menu__search; icon #icon--search_m\]$/.test(ptr[0].text) && /^c\d+@0$/.test(ptr[0].ref), 'the control that is not a link or button is listed, marked and described: ' + JSON.stringify(c1.filter((c) => c.tag !== 'a')));
    assert.ok(/^\[no text; class top-bar__item top-bar__search-button; icon #icon--find\]$/.test(ptr[1].text), 'a box with an icon and a class named like a control is listed though the page gives it no pointer cursor, and a shape that is only decoration is not: ' + JSON.stringify(ptr));
    const png = fs.readFileSync(path.join(dir, st.shot)); assert.ok(png.readUInt32BE(16) === main(st).viewport[0] && st.shot_size[0] === main(st).viewport[0], 'the picture is as wide as the page, so a point of the picture is a point of the page: ' + JSON.stringify([png.readUInt32BE(16), main(st).viewport, st.shot_size, st.shot_scaled_from]));
    assert.ok(c1.filter((c) => c.tag === 'a').length === 80 && c1.length === 82 && main(st).fields.length === 0, 'after the eighty links the list still has it, and no field is shown yet: ' + c1.length);
    answer(1, { do: 'click', ref: ptr[0].ref }); st = await state(2); const q = main(st).fields.find((f) => /search the site/i.test(f.label));
    assert.ok(st.last_step.ok === true && q, 'pressing it by its ref showed the field: ' + JSON.stringify([st.last_step, main(st).fields]));
    answer(2, { do: 'type', ref: q.ref, text: MARK }); st = await state(3); assert.ok(st.last_step.ok === true && main(st).fields.find((f) => /search the site/i.test(f.label)).filled === MARK.length, 'the marker was typed into it: ' + JSON.stringify(st.last_step)); answer(3, { do: 'finish' });
  })().catch((e) => { console.error(e && e.stack || e); child.kill(); process.exit(1); });
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      await driver; assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000));
      const done = JSON.parse(fs.readFileSync(path.join(dir, 'done.json'), 'utf8')); assert.ok(done.ok === true && /^CASE-/.test(done.case_id), 'done.json names the case: ' + JSON.stringify(done));
      const cdir = path.join(root, 'test-artifacts', 'live-cases', done.case_id); const ev = zlib.gunzipSync(fs.readFileSync(path.join(cdir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      assert.ok(ev.some((e) => e.type === 'input' && e.field && e.field.value === MARK), 'the typed text is in the journal'); assert.ok(ev.some((e) => e.type === 'click' && e.is_trusted === true), 'the press is a trusted click in the journal');
      const v = await verifyCase(cdir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'the step runner lists a pressable element that is not a link or a button', states: states.length, case: done.case_id }));
      for (const d of [dir, out]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* a temp folder */ } }
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
