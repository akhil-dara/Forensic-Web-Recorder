'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A frame sandboxed with allow-same-origin and allow-forms but without allow-scripts, holding a text field. The page
// preload also runs in subframes; in such a frame its listeners run, but Chromium refused every timer it set and logged "Blocked
// script execution" for each (every 800 ms for the frame scan, and for each scroll and DOM-change record), so the case's console
// held messages the recorder caused and that frame's scroll and DOM-change records were lost. The preload now sets its timers on
// the window around the frame. The test runner types a value into the field (its finder searches such a frame from the page around
// it, since no script can run inside it); the page writes into the frame and scrolls it. Expected: the keys and the field's
// value are recorded from the subframe, so are its scroll position and a DOM-change summary, and no "Blocked script execution"
// message is in the case. A second frame is sandboxed with allow-forms only (an opaque origin: the preload there cannot reach the
// window around it); whether script may run in it is read from how it parses <noscript>: there neither the preload nor the hook sets
// a timer. The hook installed nothing in such frames, so a page could take their clipboard functions and write past
// the clipboard quarantine; it now installs the quarantine there (only). The page calls writeText and execCommand('copy') of the
// same-origin frame only when they are the hook's own (an own property), so the analyst's clipboard is never written by this test
// even if the quarantine were missing. Expected: both are quarantined and journaled. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const VALUE = 'zq7value';
const PAGE = `<!doctype html><html><body><p>outer</p>
<iframe id="sl" sandbox="allow-same-origin allow-forms" style="width:420px;height:160px" srcdoc="<form action='/hit/form' method='post'><input name='q' type='text' aria-label='Search' style='width:300px;height:30px'></form><div style='height:2400px'>tall</div>"></iframe>
<iframe sandbox="allow-forms" style="width:300px;height:80px" srcdoc="<title>opaque-frame</title><p>one</p><p>two</p><div style='height:900px'>tall</div>"></iframe>
<script>setTimeout(function () { try { var d = document.getElementById('sl').contentDocument; for (var i = 0; i < 3; i++) { var p = d.createElement('p'); p.textContent = 'added ' + i; d.body.appendChild(p); } } catch (e) {} }, 1500);
setTimeout(function () { try { document.getElementById('sl').contentWindow.scrollTo(0, 700); } catch (e) {} }, 2500);
setTimeout(function () { var r = []; try { var w = document.getElementById('sl').contentWindow; var d = w.document; var own = Object.prototype.hasOwnProperty;
  if (own.call(w.navigator.clipboard, 'writeText')) { w.navigator.clipboard.writeText('fwr-scriptless-quarantine-test'); r.push('writeText-called'); } else r.push('writeText-not-the-hooks');
  if (own.call(d, 'execCommand')) { w.getSelection().selectAllChildren(d.body); r.push('exec=' + d.execCommand('copy')); } else r.push('execCommand-not-the-hooks'); } catch (e) { r.push('err-' + e.name); }
  fetch('/hit/quarantine?' + encodeURIComponent(r.join(','))); }, 1000);</script>
</body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = []; const srv = http.createServer((q, s) => { if (q.url.startsWith('/hit/')) hits.push(decodeURIComponent(q.url)); s.setHeader('content-type', 'text/html'); s.end(q.url === '/' ? PAGE : 'ok'); });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'scriptless-frame', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '3500', FWR_LURE_TYPE: VALUE, FWR_LURE_TYPE_FIELD: 'text', FWR_LURE_AFTER_TYPE_MS: '3000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.ok(/typing a 8-character test value into text field "q" in frame about:srcdoc [(]script-less frame/.test(log), 'the runner typed into the field of the script-less frame: ' + (log.match(/typing a [^\n]*|no visible text field[^\n]*/) || [''])[0]);
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const sub = (type) => ev.filter((e) => e.type === type && e.frame === 'subframe');
  const keys = sub('keydown'); const inputs = sub('input').filter((e) => e.field && e.field.name === 'q');
  assert.ok(keys.length >= VALUE.length, 'each key typed in the script-less frame is recorded: ' + keys.length);
  assert.ok(inputs.length >= VALUE.length && inputs.some((e) => e.field.value_length === VALUE.length), 'the field value is recorded as it grows: ' + JSON.stringify(inputs.map((e) => e.field.value_length)));
  const scrolls = sub('scroll'); assert.ok(scrolls.some((e) => e.y >= 600), 'the frame scrolled by the page around it is recorded: ' + JSON.stringify(scrolls.map((e) => e.y)));
  const muts = sub('dom-mutation-summary'); assert.ok(muts.length >= 1, 'the page writing into the frame gives a DOM-change summary from the frame');
  const ready = ev.filter((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'main-world-hooks-ready' && e.frame === 'subframe');
  const quarOnly = ready.filter((e) => /clipboard quarantine only/.test(String((e.hook_data || {}).scope || '')));
  assert.ok(quarOnly.some((e) => e.title === 'opaque-frame'), 'the hook in the opaque script-less frame installed the clipboard quarantine only: ' + JSON.stringify(ready.map((e) => [e.title, (e.hook_data || {}).scope])));
  assert.ok(quarOnly.some((e) => e.title !== 'opaque-frame') && quarOnly.every((e) => e.hook_data.hooks['clipboard-write'] === 'quarantined'), 'so did the hook in the same-origin one');
  const q = hits.find((h) => h.startsWith('/hit/quarantine?')) || ''; assert.ok(/writeText-called/.test(q) && /exec=true/.test(q), 'the frame\'s writeText and execCommand are the hook\'s own, and execCommand reported success: ' + q);
  const hookName = (e) => e.hook_event_name || e.type; const qd = ev.filter((e) => /clipboard-write-(attempt|result)/.test(hookName(e)) && e.frame === 'subframe').map((e) => [hookName(e), (e.hook_data || e).method, (e.hook_data || e).outcome]);
  assert.ok(qd.some((x) => x[0] === 'clipboard-write-attempt' && x[1] === 'navigator.clipboard.writeText'), 'the writeText call is journaled: ' + JSON.stringify(qd));
  assert.ok(qd.some((x) => x[0] === 'clipboard-write-attempt' && /execCommand[(]"copy"[)]/.test(String(x[1]))), 'the execCommand copy is journaled: ' + JSON.stringify(qd));
  assert.ok(qd.filter((x) => x[0] === 'clipboard-write-result').length >= 2 && qd.filter((x) => x[0] === 'clipboard-write-result').every((x) => x[2] === 'quarantined'), 'both were quarantined: ' + JSON.stringify(qd));
  const blocked = ev.filter((e) => /Blocked script execution/.test(String(e.message || e.text || '')));
  assert.equal(blocked.length, 0, 'the recorder and the runner caused no "Blocked script execution" message: ' + blocked.length);
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typing, scrolling and DOM changes in a script-less same-origin frame', keys: keys.length, inputs: inputs.length, scrolls: scrolls.length, mutation_summaries: muts.length, quarantined: qd.filter((x) => x[0] === 'clipboard-write-result').length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
