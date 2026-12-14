'use strict';
// Two cases in one run of the real application: record (blank tab, no network needed), finish and seal, press "New case",
// record again, finish and seal. Both cases must exist and verify. The recorder window must still refuse other navigations.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-new-case-'));
process.env.FWR_CASE_ROOT = root;
const { app, BrowserWindow } = require('electron');
app.setPath('userData', path.join(root, 'user-data'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout, interval = 250) { const t0 = Date.now(); while (Date.now() - t0 < timeout) { const v = await fn().catch(() => null); if (v) return v; await wait(interval); } return null; }
const finish = (code, message) => { if (message) console.log(message); require('./temp-root').removeTempRoot(root); app.exit(code); };
setTimeout(() => finish(1, 'TIMEOUT'), 180000);
(async () => {
  require('../app/main.js'); await app.whenReady();
  const win = await waitFor(async () => BrowserWindow.getAllWindows()[0], 15000);
  const js = (s) => win.webContents.executeJavaScript(s);
  const ids = [];
  for (let round = 1; round <= 2; round++) {
    assert.ok(await waitFor(() => js('Boolean(document.querySelector("#startBtn")) && !document.querySelector("#startBtn").disabled'), 20000), `round ${round}: start screen ready`);
    await js(`(() => { document.querySelector('#initialUrl').value = ''; document.querySelector('#startBtn').click(); })()`);
    const id = await waitFor(() => js(`(() => { const m = /CASE-[0-9]{14}-[0-9a-f]{6}/.exec((document.querySelector('#statusCase') || {}).textContent || ''); return m ? m[0] : null; })()`), 20000);
    assert.ok(id, `round ${round}: a case is recording`); ids.push(id);
    await wait(2500);
    await js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Finish/.test(x.textContent)); window.confirm = () => true; setTimeout(() => b.click(), 0); })()`);
    assert.ok(await waitFor(() => js(`[...document.querySelectorAll('#finishActions button')].some((b) => /Custom report/.test(b.textContent))`), 90000), `round ${round}: sealed`);
    if (round === 1) { assert.ok(await js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'New case'); if (!b) return false; setTimeout(() => b.click(), 0); return true; })()`), 'New case button present'); await wait(1500); }
  }
  assert.notEqual(ids[0], ids[1], 'the second recording is a new case');
  for (const id of ids) { const v = await require('../lib/case-verifier').verifyCase(path.join(root, id)); assert.ok(v.valid && v.sealed, `${id} verifies and is sealed`); }
  const before = win.webContents.getURL(); await js("location.href = 'https://example.com/'").catch(() => null); await wait(1500);
  assert.equal(win.webContents.getURL(), before, 'the recorder window still refuses to leave its own page');
  finish(0, JSON.stringify({ ok: true, cases: ids }));
})().catch((error) => finish(1, 'FAIL ' + (error.stack || error.message)));
