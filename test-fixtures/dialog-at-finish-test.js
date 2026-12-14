'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A page dialog left open when the recording is finished. Seen on a phishing kit driven step by step: after the code was
// sent the page called alert("Incorrect Verificaiton code"); nobody closed it, and at finish the recorder ended with a native abort
// ("bad_variant_access") after the NetLog was closed and before the case was sealed, leaving an unsealed case.
// The page here opens an alert when its button is pressed (loopback). Expected: the dialog is journaled; the run ends normally; the
// case is sealed and verifies; the journal says the recorder closed the dialog at finish.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib'); const os = require('node:os');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const PAGE = '<!doctype html><html><head><title>Verify</title></head><body><h1>Enter the code</h1><input id="c" name="code"><button id="b" type="button">Verify Code</button><script>document.getElementById("b").addEventListener("click", function () { fetch("/code", { method: "POST", body: JSON.stringify({ code: document.getElementById("c").value }) }).then(function () { alert("Incorrect verification code"); }); });</script></body></html>';
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); if (q.method === 'POST') { q.resume(); q.on('end', () => s.end('{"ok":false}')); return; } s.end(PAGE); });
srv.listen(0, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-dialog-'));
  const steps = [{ do: 'click', selector: '#c' }, { do: 'type', text: '482913' }, { do: 'click', selector: '#b', after: 3000 }, { do: 'wait', ms: 1500 }];
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'dialog-at-finish', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '2500', FWR_LURE_STEPS: JSON.stringify(steps), FWR_LURE_OUT: out };
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally (exit ' + code + '):\n' + log.slice(-1500));
      const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was sealed: ' + log.slice(-600)); const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]);
      const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      const opened = ev.filter((e) => e.type === 'javascript-dialog'); assert.ok(opened.length === 1 && opened[0].dialog_type === 'alert' && opened[0].message === 'Incorrect verification code', 'the dialog is journaled with its words: ' + JSON.stringify(opened.map((e) => [e.dialog_type, e.message])));
      const closed = ev.filter((e) => e.type === 'javascript-dialog-closed-by-recorder'); assert.ok(closed.length === 1 && closed[0].at === 'finish' && closed[0].dialog_type === 'alert', 'the journal says the recorder closed it at finish: ' + JSON.stringify(ev.filter((e) => /dialog/.test(e.type)).map((e) => [e.type, e.at])));
      assert.ok(closed[0].event_sequence > opened[0].event_sequence && ev.some((e) => e.type === 'session-finish-requested' && e.event_sequence < closed[0].event_sequence), 'after finish was asked for');
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'a page dialog left open at finish', case: m[1] }));
      try { fs.rmSync(out, { recursive: true, force: true }); } catch (_) { /* a temp folder */ }
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
