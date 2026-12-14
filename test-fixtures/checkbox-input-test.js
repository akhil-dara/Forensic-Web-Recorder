'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A check box clicked in the recorder: the browser fires "input" with the box's value attribute ("on"), which is not typing. The
// journal's input event records the box's state after the click (field.checked), and the case report says the analyst ticked a
// check box, never that "on" was typed in a field. Runs the real recorder through tools/live-lure-run.js; loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const html = `<!doctype html><html><body style="font:16px sans-serif">
<label style="display:inline-flex;gap:8px;align-items:center;padding:14px;border:1px solid #888"><input type="checkbox" id="checkbox-verify" style="width:24px;height:24px"> Verify you are human</label>
<p id="state">not ticked</p>
<script>document.getElementById('checkbox-verify').addEventListener('change', function (e) { document.getElementById('state').textContent = e.target.checked ? 'ticked' : 'not ticked'; });</script>
</body></html>`;

const srv = http.createServer((q, s) => { if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(html); } s.end(''); });
srv.listen(0, '127.0.0.1', () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'checkbox-input', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_AFTER_CLICK_MS: '2500' };
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  child.on('error', (e) => { srv.close(); console.error(e); process.exit(1); });
  child.on('exit', async (code) => {
    srv.close();
    try {
      assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]);
      const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
      const box = ev.filter((e) => e.type === 'input' && e.field && e.field.type === 'checkbox');
      assert.ok(box.length >= 1, 'the click on the box gave an input event: ' + log.slice(-1200));
      assert.equal(box[box.length - 1].field.checked, true, 'the input event records that the box is ticked: ' + JSON.stringify(box[box.length - 1].field));
      assert.equal(box[box.length - 1].field.value, 'on', 'the value is the box’s value attribute, kept as it was');
      const change = ev.filter((e) => e.type === 'change' && e.field && e.field.type === 'checkbox');
      assert.ok(change.every((e) => e.field.checked === true), 'the change event records the state too: ' + JSON.stringify(change.map((e) => e.field)));
      const report = fs.readFileSync(path.join(dir, 'report.html'), 'utf8').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      assert.ok(/Analyst ticked a check box/.test(report), 'the report says the box was ticked');
      assert.ok(!/typed in a field/.test(report) && !/typed in \d+ field/.test(report), 'the report does not call the box typing');
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'checkbox-input', events: box.length }));
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
