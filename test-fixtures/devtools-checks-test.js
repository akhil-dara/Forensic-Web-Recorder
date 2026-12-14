'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// The checks a phishing kit used to tell that developer tools were attached, run against the recorder. A live kit sent the
// recorder's visit to an encyclopedia with "#devtools-detected" in the address; its script (kept in the case) holds three checks:
//   size:     window.outerWidth - window.innerWidth > 160, or the same for the heights
//   debugger: a debugger statement that takes more than 100 ms
//   console:  an element whose id is a getter, passed to console.log; the getter runs when something formats the element
// Page (loopback): the same three checks, each on its own, with the numbers each one saw, reported to the test's server.
// Expected: none of them fires in the recorder. Loopback only; made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const PAGE = '<!doctype html><html><head><title>Checks</title></head><body><h1>Checks</h1><script>\n'
  + 'setTimeout(function () { var out = { size: { outerW: window.outerWidth, innerW: window.innerWidth, outerH: window.outerHeight, innerH: window.innerHeight } };\n'
  + '  out.size.fired = (window.outerWidth - window.innerWidth > 160) || (window.outerHeight - window.innerHeight > 160);\n'
  + '  var t0 = performance.now(); debugger; var dt = performance.now() - t0; out.debugger = { ms: Math.round(dt), fired: dt > 100 };\n'
  + '  var hit = false; var el = new Image(); Object.defineProperty(el, "id", { get: function () { hit = true; return "x"; } }); console.log(el);\n'
  + '  setTimeout(function () { out.console = { fired: hit }; fetch("/report", { method: "POST", body: JSON.stringify(out) }); }, 800); }, 1500);\n'
  + '</script></body></html>';
let report = null;
const srv = http.createServer((q, s) => { if (q.url === '/report') { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { try { report = JSON.parse(b); } catch (_) { report = { bad: b }; } s.end('ok'); }); return; } s.setHeader('content-type', 'text/html'); s.end(PAGE); });
srv.listen(0, () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'devtools-checks', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '6000' }; delete env.FWR_LURE_STEPS; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written'); assert.ok(report && report.size && report.debugger && report.console, 'the page reported its three checks: ' + JSON.stringify(report));
      console.log('checks as the page saw them: ' + JSON.stringify(report));
      assert.equal(report.size.fired, false, 'the window-size check does not fire: ' + JSON.stringify(report.size)); assert.equal(report.debugger.fired, false, 'the debugger statement does not take long: ' + JSON.stringify(report.debugger)); assert.equal(report.console.fired, false, 'the getter on an element passed to console.log is not read');
      const v = await verifyCase(path.join(root, 'test-artifacts', 'live-cases', m[1])); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'a kit\u2019s three developer-tools checks do not fire in the recorder' }));
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
