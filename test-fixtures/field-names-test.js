'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A field is named by its label, and a choice in a drop-down by the option that was shown. On a real page of form controls
// the report said "typed in a field ... in "exampleFormControlInput1"" (the field's id; its label reads "Email address") and "chose an
// option "1"" (the option reads "One"): the recorder took a name only from aria-label, title or the element's own text, and kept only
// the value of a drop-down.
// Page (loopback): a field with <label for>, a field inside its <label>, a field named by aria-labelledby, a drop-down with a label,
// and a search field with no label at all, only the hint written in it (its placeholder).
// Steps: type in each field, choose the second option with the keyboard.
// Expected: each input event's target carries the label as accessible_name; the drop-down's event carries option_text beside the value;
// the report tells the fields by their labels and the choice as "Small" (value "s"). Loopback only; made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib'); const os = require('node:os');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const PAGE = '<!doctype html><html><head><title>Order form</title></head><body><h1>Order form</h1><p><label for="f1">Your name</label> <input id="f1" name="n1"></p><p><label>Company <input id="f2" name="n2"></label></p><p><span id="cityLabel">Billing city</span> <input id="f3" name="n3" aria-labelledby="cityLabel"></p><p><input id="f4" type="search" placeholder="Search the shop"></p><p><label for="pick">Size</label> <select id="pick" name="size"><option value="">Choose a size</option><option value="s">Small</option><option value="l">Large</option></select></p></body></html>';
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(PAGE); });
srv.listen(0, () => {
  const steps = [{ do: 'click', selector: '#f1' }, { do: 'type', text: 'decoy one' }, { do: 'click', selector: '#f2' }, { do: 'type', text: 'decoy two' }, { do: 'click', selector: '#f3' }, { do: 'type', text: 'decoy three' }, { do: 'click', selector: '#f4' }, { do: 'type', text: 'decoy four' }, { do: 'click', selector: '#pick', after: 1200 }, { do: 'key', key: 'ArrowDown', after: 600 }, { do: 'key', key: 'Enter', after: 1200 }];
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-fieldnames-'));
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'field-names', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '3000', FWR_LURE_STEPS: JSON.stringify(steps), FWR_LURE_OUT: out }; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 280000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      const last = (id) => ev.filter((e) => e.type === 'input' && ((e.target || {}).attributes || {}).id === id).pop(); const names = ['f1', 'f2', 'f3', 'pick', 'f4'].map((id) => { const e = last(id); return e ? (e.target || {}).accessible_name : null; });
      assert.deepEqual(names, ['Your name', 'Company', 'Billing city', 'Size', 'Search the shop'], 'each field is named by its label, and one with no label by the hint written in it (a site\u2019s search box was \u201ca field\u201d in the findings): ' + JSON.stringify(names));
      const sel = last('pick'); assert.ok(sel && sel.field.value === 's' && sel.field.option_text === 'Small', 'the drop-down\u2019s event holds the option that was shown beside its value: ' + JSON.stringify(sel && sel.field));
      const report = fs.readFileSync(path.join(dir, 'report.html'), 'utf8').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      assert.ok(/Analyst typed in a field .{0,6}\u201cdecoy one\u201d in \u201cYour name\u201d/.test(report) && /in \u201cCompany\u201d/.test(report) && /in \u201cBilling city\u201d/.test(report), 'the report tells the fields by their labels: ' + (report.match(/Analyst typed in a field.{0,80}/g) || []).join(' | '));
      assert.ok(/Analyst chose an option .{0,6}\u201cSmall\u201d \(value \u201cs\u201d\) in \u201cSize\u201d/.test(report), 'and the choice by the option shown: ' + (report.match(/Analyst chose an option.{0,80}/g) || []).join(' | '));
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'fields named by their labels, a drop-down choice by the option shown' })); try { fs.rmSync(out, { recursive: true, force: true }); } catch (_) { /* a temp folder */ }
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
