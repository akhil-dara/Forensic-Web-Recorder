'use strict';
// Real-app scroll check: records a long local page, sends real mouse-wheel input to the tab and reports whether it scrolled.
// Run: npx electron test-fixtures/scroll-probe.js
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-scroll-'));
process.env.FWR_CASE_ROOT = path.join(root, 'cases');
const page = path.join(__dirname, '..', 'test-artifacts', 'scroll-fixture.html');
fs.mkdirSync(path.dirname(page), { recursive: true });
fs.writeFileSync(page, `<!doctype html><title>scroll fixture</title><body style="margin:0;font:16px sans-serif">${Array.from({ length: 200 }, (_, i) => `<p style="margin:0;padding:8px 16px;border-bottom:1px solid #ddd">line ${i + 1}</p>`).join('')}</body>`);
const { app, BrowserWindow, webContents } = require('electron');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout) { const t0 = Date.now(); while (Date.now() - t0 < timeout) { const v = await fn().catch(() => null); if (v) return v; await wait(250); } return null; }

(async () => {
  require('../app/main.js'); await app.whenReady();
  const win = await waitFor(async () => BrowserWindow.getAllWindows()[0], 15000);
  await waitFor(() => win.webContents.executeJavaScript('!document.querySelector("#startBtn").disabled'), 20000);
  await win.webContents.executeJavaScript(`document.querySelector('#profile').value = 'win11-chrome-desktop'; document.querySelector('#initialUrl').value = ${JSON.stringify('file:///' + page.replace(/\\/g, '/'))}; document.querySelector('#startBtn').click();`);
  const id = await waitFor(() => win.webContents.executeJavaScript('document.querySelector("webview")?.getWebContentsId?.() || 0'), 30000);
  const tab = webContents.fromId(Number(id));
  await waitFor(async () => /scroll-fixture/.test(tab.getURL()), 20000); await wait(1500);
  const before = await tab.executeJavaScript('({ y: scrollY, inner: [innerWidth, innerHeight], scrollH: document.documentElement.scrollHeight, overflow: getComputedStyle(document.documentElement).overflowY + "/" + getComputedStyle(document.body).overflowY })');
  const box = await win.webContents.executeJavaScript('(() => { const r = document.querySelector("webview.active").getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })()');
  for (let i = 0; i < 6; i++) { tab.sendInputEvent({ type: 'mouseWheel', x: 200, y: 200, deltaX: 0, deltaY: -240, canScroll: true }); await wait(120); }
  await wait(600);
  const after = await tab.executeJavaScript('scrollY');
  const result = { webview_box: box, page_before: before, scrollY_after_wheel: after };
  console.log(JSON.stringify(result));
  await win.webContents.executeJavaScript('window.fwr.finishCase()').catch(() => {});
  assert.ok(before.inner[1] <= box.h + 2, `page viewport ${before.inner[1]}px is taller than the visible tab ${box.h}px: the bottom is unreachable`);
  assert.ok(after > before.y, 'mouse wheel did not scroll the page');
  console.log(JSON.stringify({ ok: true }));
  app.exit(0);
})().catch((error) => { console.error(error.stack || error); app.exit(1); });
