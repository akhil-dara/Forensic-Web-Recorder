'use strict';
// When the recorder's main process does not run for a while (here: it is made to sleep 6 s), the journal, the window and the report
// say so as a fact, with the interval and the CPU used, and name no cause (Windows reported no sleep).
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const zlib = require('node:zlib');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-stall-'));
process.env.FWR_CASE_ROOT = root;
const { app, BrowserWindow } = require('electron');
app.setPath('userData', path.join(root, 'user-data'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout, interval = 250) { const t0 = Date.now(); while (Date.now() - t0 < timeout) { const v = await fn().catch(() => null); if (v) return v; await wait(interval); } return null; }
const finish = (code, message) => { if (message) console.log(message); require('./temp-root').removeTempRoot(root); app.exit(code); };
setTimeout(() => finish(1, 'TIMEOUT'), 150000);
(async () => {
  require('../app/main.js'); await app.whenReady();
  const win = await waitFor(async () => BrowserWindow.getAllWindows()[0], 15000);
  const js = (s) => win.webContents.executeJavaScript(s);
  await waitFor(() => js('Boolean(document.querySelector("#startBtn")) && !document.querySelector("#startBtn").disabled'), 20000);
  await js(`(() => { document.querySelector('#initialUrl').value = ''; document.querySelector('#startBtn').click(); })()`);
  const id = await waitFor(() => js(`(() => { const m = /CASE-[0-9]{14}-[0-9a-f]{6}/.exec((document.querySelector('#statusCase') || {}).textContent || ''); return m ? m[0] : null; })()`), 20000);
  assert.ok(id, 'recording');
  await wait(2500);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000); // the main process does not run for 6 s
  await wait(2500);
  const toast = await js(`document.querySelector('#toast').textContent`);
  assert.match(toast, /did not run for [56] s/, 'the window says the recorder did not run');
  await js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Finish/.test(x.textContent)); window.confirm = () => true; setTimeout(() => b.click(), 0); })()`);
  assert.ok(await waitFor(() => js(`[...document.querySelectorAll('#finishActions button')].some((b) => /Custom report/.test(b.textContent))`), 90000), 'sealed');
  const dir = path.join(root, id);
  const events = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString('utf8').split('\n').filter(Boolean).map(JSON.parse);
  const stalls = events.filter((e) => e.type === 'recording-stalled');
  assert.equal(stalls.length, 1, 'one stall journaled');
  assert.ok(stalls[0].stalled_ms >= 5000 && stalls[0].stalled_ms <= 8000, `stall length ${stalls[0].stalled_ms} ms`);
  assert.ok(!stalls[0].os_reported_sleep, 'no sleep was reported, so none is claimed');
  assert.ok(!/antivirus|security software|kaspersky|defender/i.test(stalls[0].note), 'no cause is assumed');
  const report = fs.readFileSync(path.join(dir, 'report.html'), 'utf8');
  assert.match(report, /The recorder did not run for [56] s/, 'the report lists the interval');
  const v = await require('../lib/case-verifier').verifyCase(dir); assert.ok(v.valid && v.sealed, 'the case still verifies');
  finish(0, JSON.stringify({ ok: true, stalled_ms: stalls[0].stalled_ms, cpu_ms: stalls[0].main_process_cpu_ms }));
})().catch((error) => finish(1, 'FAIL ' + (error.stack || error.message)));
