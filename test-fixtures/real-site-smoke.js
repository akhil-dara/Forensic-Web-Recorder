const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, webContents } = require('electron');

const root = path.join(process.env.HOME || process.cwd(), 'Documents', 'ForensicWebRecorder');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(fn, timeout = 30000, interval = 250) { const started = Date.now(); while (Date.now() - started < timeout) { const value = await fn(); if (value) return value; await wait(interval); } throw new Error('Timed out waiting for condition'); }
function newestManifest() { const dir = path.join(root, 'cases'); if (!fs.existsSync(dir)) return null; return fs.readdirSync(dir).filter((n) => n.startsWith('CASE-')).map((n) => path.join(dir, n, 'manifest.json')).filter(fs.existsSync).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]; }
(async () => {
  console.error('real:boot'); require('../app/main.js'); await app.whenReady(); console.error('real:ready'); const win = BrowserWindow.getAllWindows()[0]; assert.ok(win, 'main window missing'); win.show(); win.focus(); await wait(600);
  const before = newestManifest();
  console.error('real:start-ui'); await Promise.race([win.webContents.executeJavaScript(`document.querySelector('#initialUrl').value='https://www.google.com/'; document.querySelector('#mode').value='standard'; document.querySelector('#startBtn').click();`), wait(15000).then(() => { throw new Error('timeout: start UI'); })]); console.error('real:start-ui-done');
  console.error('real:wait-tab'); const tabId = await waitFor(() => win.webContents.executeJavaScript('document.querySelector("webview")?.dataset.tabId || ""').catch(() => ''), 15000); console.error('real:tab', tabId);
  console.error('real:wait-webcontents'); const webviewId = await waitFor(() => win.webContents.executeJavaScript('document.querySelector("webview")?.getWebContentsId?.() || 0').catch(() => 0), 30000); console.error('real:webcontents', webviewId);
  const browser = webContents.fromId(Number(webviewId)); assert.ok(browser, 'Google webContents missing');
  console.error('real:wait-google'); await waitFor(() => { const url = browser.getURL(); return /^https:\/\/www\.google\./.test(url) ? url : ''; }, 45000); console.error('real:google-loaded', browser.getURL());
  console.error('real:wait-title'); await waitFor(() => browser.getTitle().length > 0, 15000); console.error('real:title', browser.getTitle());
  const url = browser.getURL(); const title = browser.getTitle(); const userAgent = await browser.executeJavaScript('navigator.userAgent');
  assert.ok(url.startsWith('https://www.google.'), `unexpected real-site URL: ${url}`); assert.ok(title.length > 0, 'real-site title missing'); assert.ok(userAgent.length > 0, 'profile User-Agent missing');
  console.error('real:screenshot'); await Promise.race([win.webContents.executeJavaScript(`window.fwr.captureScreenshot({ tabId: ${JSON.stringify(tabId)}, reason: 'real-site-smoke' })`), wait(15000).then(() => { throw new Error('timeout: real-site screenshot'); })]); await wait(400);
  console.error('real:finish'); await win.webContents.executeJavaScript('window.confirm=()=>true; document.querySelector("#finishBtn").click()'); await waitFor(() => win.webContents.executeJavaScript('document.querySelector("#statusText")?.textContent === "Complete"').catch(() => false), 25000);
  const manifestPath = newestManifest(); assert.ok(manifestPath && manifestPath !== before, 'real-site case was not created'); const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); const eventData = require('node:zlib').gunzipSync(fs.readFileSync(path.join(path.dirname(manifestPath), 'events.ndjson.gz'))).toString('utf8');
  assert.ok(manifest.event_count > 0, 'real-site case has no events'); assert.match(eventData, /tab-registered|page-title|network-request|screenshot/); assert.ok(manifest.artifact_count >= 1, 'real-site screenshot/artifact missing');
  console.log(JSON.stringify({ ok: true, site: 'https://www.google.com/', observed_url: url, title, profile_user_agent: userAgent, tab_id: tabId, event_count: manifest.event_count, artifact_count: manifest.artifact_count, case_id: manifest.case_id }));
  win.destroy(); app.quit(); process.exit(0);
})().catch((error) => { console.error(error.stack || error); app.exit(1); });
