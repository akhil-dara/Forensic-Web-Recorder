'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// The site runner's list of steps types only into a field that took the focus. A scripted click sometimes does not give a
// field the focus (seen as an intermittent failure of steps-runner-test: "the text went to the field that was clicked"), and the type
// step that followed pressed its keys all the same, so they went to the page, outside the field. The step-by-step mode already checks
//; the list mode did not.
// Page A: a field under a cover that goes away once it has been clicked, so the first click cannot focus the field. Page B: a cover that stays.
// Expected A: the click is repeated once, the field has the focus, the text is typed into it, and the log says the click was repeated.
// Expected B: the click is logged as not having focused the field, the type step is refused with a note, and no key of the text is
// pressed. Loopback only; made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib'); const os = require('node:os');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const TEXT = 'zebra quartz';
const page = (cover) => '<!doctype html><html><head><title>Focus</title></head><body><h1>Focus</h1><p><label for="q">Search</label> <input id="q" name="q" style="width:300px"></p>' + cover + '</body></html>';
const PAGE_A = page('<div id="cover" style="position:fixed;left:0;top:0;right:0;bottom:0;background:rgba(0,0,0,0.02)" onclick="this.remove()"></div>');
const PAGE_B = page('<div id="cover" style="position:fixed;left:0;top:0;right:0;bottom:0;background:rgba(0,0,0,0.02)"></div>');
function run(PAGE, id) { return new Promise((resolve, reject) => { const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(PAGE); });
  srv.listen(0, () => { const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-focus-')); const steps = [{ do: 'click', selector: '#q' }, { do: 'type', text: TEXT }, { do: 'wait', ms: 600 }];
    const env = { ...process.env, FWR_LURE: JSON.stringify({ id, url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '3000', FWR_LURE_STEPS: JSON.stringify(steps), FWR_LURE_OUT: out }; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
    const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; }); const timer = setTimeout(() => { child.kill(); }, 240000);
    child.on('exit', (code) => { clearTimeout(timer); srv.close(); try { assert.equal(code, 0, id + ': the recorder run ended normally:\n' + log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written'); const sum = JSON.parse(fs.readFileSync(path.join(out, id + '.json'), 'utf8')); const ev = zlib.gunzipSync(fs.readFileSync(path.join(root, 'test-artifacts', 'live-cases', m[1], 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse); try { fs.rmSync(out, { recursive: true, force: true }); } catch (_) { /* a temp folder */ } resolve({ acts: sum.actions || [], ev }); } catch (e) { reject(e); } }); child.on('error', reject); }); }); }
(async () => {
  const a = await run(PAGE_A, 'runner-focus-a'); const ca = a.acts.find((x) => x.do === 'click'); const ta = a.acts.find((x) => x.do === 'type');
  assert.ok(ca && ca.ok === true && ca.focus_retry === true && ca.field_focused === true, 'A: the click was repeated once and the field has the focus: ' + JSON.stringify(ca && [ca.ok, ca.focus_retry, ca.field_focused]));
  assert.ok(ta && ta.ok === true && ta.focused && ta.focused.id === 'q', 'A: the text went to the field: ' + JSON.stringify(ta && [ta.ok, ta.focused, ta.note]));
  assert.ok(a.ev.some((e) => e.type === 'input' && e.field && e.field.value === TEXT), 'A: and the field ended with the text');
  const b = await run(PAGE_B, 'runner-focus-b'); const cb = b.acts.find((x) => x.do === 'click'); const tb = b.acts.find((x) => x.do === 'type');
  assert.ok(cb && cb.field_focused === false && cb.focus_retry === true, 'B: the click is logged as not having focused the field: ' + JSON.stringify(cb && [cb.ok, cb.focus_retry, cb.field_focused]));
  assert.ok(tb && tb.ok === false && /did not take the focus/.test(tb.note || ''), 'B: the type step is refused and says why: ' + JSON.stringify(tb && [tb.ok, tb.note]));
  assert.equal(b.ev.filter((e) => e.type === 'keydown' && (e.key === 'z' || e.key === 'q')).length, 0, 'B: no key of the text was pressed');
  console.log(JSON.stringify({ ok: true, test: 'the list of steps types only into a field that took the focus' }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
