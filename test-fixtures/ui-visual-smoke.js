'use strict';
// Captures the recorder UI in its main states, day and night, for visual review.
// Output: FWR_VISUAL_OUT (default: a temp folder). Files: start, start-dark, session, session-dark, permission, context-menu, finished.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const root = process.env.FWR_VISUAL_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-ui-visual-')); fs.mkdirSync(root, { recursive: true });
  const prefix = process.env.FWR_VISUAL_PREFIX || '';
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-ui-visual-data-')));
  await app.whenReady();
  const win = new BrowserWindow({ show: true, width: 1500, height: 980, webPreferences: { preload: path.join(__dirname, 'ui-preload.js'), contextIsolation: true, nodeIntegration: false, webviewTag: true, sandbox: false } });
  await win.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
  const js = (code) => win.webContents.executeJavaScript(code);
  // Captures are evidence: no transitions or animations mid-frame, two painted frames before each shot, never an empty image.
  await js(`(() => { const s = document.createElement('style'); s.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}'; document.head.appendChild(s); })()`);
  const files = [];
  const shot = async (name, theme) => {
    await js(theme === 'dark' ? "document.documentElement.setAttribute('data-theme','dark')" : "document.documentElement.setAttribute('data-theme','light')");
    await js('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))'); await wait(250);
    let image = await win.capturePage();
    for (let i = 0; i < 5 && image.isEmpty(); i++) { await wait(300); image = await win.capturePage(); }
    if (image.isEmpty()) throw new Error(`empty capture for ${name}`);
    const file = path.join(root, `${prefix}${name}.png`); fs.writeFileSync(file, image.toPNG()); files.push(path.basename(file));
  };
  await wait(400);
  await shot('start', 'light'); await shot('start-dark', 'dark');
  await js('document.querySelector("#initialUrl").value = "https://login-example.invalid/landing?via=redirect"; document.querySelector("#startBtn").click()'); await wait(400);
  await js('window.fwr.__test.fire("popup-requested", { popupId: "POP-1", openerTabId: document.querySelector(".tab").dataset.tabId, url: "https://login-example.invalid/invoice", disposition: "background-tab", frameName: "" })');
  const now = () => new Date().toISOString();
  await js(`window.fwr.__test.fire("live-feed", { total: 418, artifacts: 23, fresh: [{ event_id: "E1", type: "network-request", tab_id: "TAB-1", t: "${now()}", url: "https://login-example.invalid/landing" }, { event_id: "E2", type: "click", t: "${now()}", detail: "a#invoice" }, { event_id: "E3", type: "popup-request", relation: "derived", t: "${now()}", url: "https://login-example.invalid/invoice" }, { event_id: "E4", type: "download-complete", t: "${now()}", detail: "invoice.pdf" }, { event_id: "E5", type: "clipboard-write-attempt", t: "${now()}", detail: "powershell-like" }, { event_id: "E6", type: "permission-request", t: "${now()}", detail: "notifications" }, { event_id: "E7", type: "websocket-frame-received", t: "${now()}", url: "wss://login-example.invalid/sockjs" }, { event_id: "E8", type: "console", t: "${now()}", detail: "Mixed content warning" }], health: { overall: "partial", counts: { captured: 13, redacted: 1 }, issue_count: 2 }, video: [{ window_id: "WIN-main", status: "captured", frame_count: 1284, observed_fps: 9.9, dropped_frames: 0 }] })`);
  await wait(300);
  await js(`window.fwr.__test.fire("live-feed", { total: 1223, artifacts: 23, fresh: [], health: { overall: 'partial', counts: { captured: 13, redacted: 1 }, issue_count: 2 }, video: [], story: { windows: [{ window_id: 'WIN-main', kind: 'main', tab_ids: ['TAB-1', 'TAB-2'] }, { window_id: 'WIN-popup-002', kind: 'popup', opener_tab_id: 'TAB-2', popup_id: 'POP-2', tab_ids: ['TAB-3'] }], tabs: [
  { tab_id: 'TAB-1', window_id: 'WIN-main', opener_tab_id: null, popup_id: null, title: 'ThingLink Scenario "Invoice@thedit"', url: 'https://www.thinglink.invalid/coursecard/2176', host: 'www.thinglink.invalid', closed: false, first_at: "${now()}", counts: { requests: 42, hosts: 9, popups: 1, clipboard: 0, downloads: 0, credentials: 0, permissions: 0, contract_reads: 0, console_errors: 0, dialogs: 0 }, flags: [], pages: [{ url: 'https://www.thinglink.invalid/coursecard/2176', host: 'www.thinglink.invalid', title: 'ThingLink Scenario', at: "${now()}", redirects: 2 }] },
  { tab_id: 'TAB-2', window_id: 'WIN-main', opener_tab_id: 'TAB-1', popup_id: 'POP-1', title: 'OneDrive — Sign in to continue', url: 'https://auth-static-windows.lure.invalid/', host: 'auth-static-windows.lure.invalid', closed: false, first_at: "${now()}", counts: { requests: 31, hosts: 3, popups: 3, clipboard: 0, downloads: 0, credentials: 0, permissions: 0, contract_reads: 0, console_errors: 0, dialogs: 0 }, flags: [], pages: [{ url: 'https://auth-static-windows.lure.invalid/', host: 'auth-static-windows.lure.invalid', title: 'OneDrive — Sign in to continue', at: "${now()}", redirects: 0 }] },
  { tab_id: 'TAB-3', window_id: 'WIN-popup-002', opener_tab_id: 'TAB-2', popup_id: 'POP-2', title: 'Sign in to your account', url: 'https://login.microsoftonline.com/common/oauth2/deviceauth', host: 'login.microsoftonline.com', closed: false, first_at: "${now()}", counts: { requests: 9, hosts: 2, popups: 0, clipboard: 0, downloads: 0, credentials: 1, permissions: 0, contract_reads: 0, console_errors: 0, dialogs: 0 }, flags: ['credentials'], pages: [{ url: 'https://microsoft.com/devicelogin', host: 'microsoft.com', title: '', at: "${now()}", redirects: 0 }, { url: 'https://login.microsoftonline.com/common/oauth2/deviceauth', host: 'login.microsoftonline.com', title: 'Sign in to your account', at: "${now()}", redirects: 1 }] }] }, observations: [{ id: 'device-code-phishing', weight: 'high', title: 'Device-code sign-in reached from auth-static-windows.lure.invalid', detail: 'The page on auth-static-windows.lure.invalid led to the provider’s genuine device sign-in step (https://login.microsoftonline.com/common/oauth2/deviceauth) after polling auth-static-windows.lure.invalid 6 times for a status. In device-code phishing the attacker starts the device authorization and the victim’s real sign-in, MFA included, grants the attacker’s device a token; the code shown on the page is the attacker’s.', tab_id: 'TAB-2', ms: Date.now(), event_ids: ['E9'] }, { id: 'popup-without-gesture', weight: 'notable', title: 'Popup opened without a user gesture', detail: 'auth-static-windows.lure.invalid opened a window with no click in the preceding second.', tab_id: 'TAB-2', ms: Date.now(), event_ids: ['E3'] }, { id: 'cross-origin-redirect', weight: 'info', title: 'Cross-origin redirect chain: safelinks → mimecast → thinglink', detail: '', tab_id: 'TAB-1', ms: Date.now(), event_ids: [] }] })`);
  await wait(300);
  await js('document.querySelector("#toast").classList.add("hidden")');
  await shot('session', 'light'); await shot('session-dark', 'dark');
  await js('document.querySelector("[data-panel=feed]").click()'); await wait(150); await shot('session-log', 'light'); await js('document.querySelector("[data-panel=analysis]").click()');
  await js('window.fwr.__test.fire("permission-prompt", { promptId: "PERM-0001", tabId: document.querySelector(".tab.active").dataset.tabId, origin: "https://login-example.invalid", permission: "notifications", details: {}, timeoutMs: 60000, pageUrl: "https://login-example.invalid/landing" })'); await wait(200);
  await shot('permission', 'light');
  await js('document.querySelector("#permissionBar .deny")?.click()'); await wait(200);
  await js('window.fwr.__test.fire("context-menu", { menuId: "MENU-1", tabId: document.querySelector(".tab.active").dataset.tabId, x: 320, y: 180, items: [{ id: "open-link-foreground-tab", label: "Open link in new tab", enabled: true }, { id: "open-link-background-tab", label: "Open link in background tab", enabled: true }, { id: "copy-link-address", label: "Copy link address", enabled: true }, "separator", { id: "capture-screenshot", label: "Capture screenshot now", enabled: true }], contextKind: "link" })'); await wait(200);
  await shot('context-menu', 'light');
  await js('document.querySelector("#contextMenu button").click(); window.confirm = () => true; document.querySelector("#finishBtn").click()');
  for (let i = 0; i < 40 && !(await js('document.querySelectorAll("#finishStages li.done").length === 6 && !document.querySelector("#finishResult").classList.contains("hidden")')); i++) await wait(150);
  await js('document.querySelector("#toast").classList.add("hidden")');
  await shot('finished', 'light');
  console.log(JSON.stringify({ ok: true, out: root, files }));
  win.destroy(); app.quit(); process.exit(0);
})().catch((error) => { console.error(error.stack || error); try { app.quit(); } catch (_) { } process.exit(1); });
