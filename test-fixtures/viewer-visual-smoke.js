'use strict';
// Renders the fixture case viewer and writes screenshots of the main views for visual review.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { buildFixtureCase } = require('./build-fixture-case');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-viewer-visual-'));
app.setPath('userData', path.join(root, 'user-data'));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
(async () => {
  await app.whenReady();
  // Optional: pass a case folder to screenshot a real case instead of the fixture.
  const caseDir = process.argv.find((a) => fs.existsSync(path.join(a, 'case-viewer.html'))) || (await buildFixtureCase({ rootDir: root, frames: 20, fps: 10 })).caseDir;
  const win = new BrowserWindow({ show: false, width: 1600, height: 1000, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  await win.loadFile(path.join(caseDir, 'case-viewer.html'));
  await wait(600);
  const shots = [];
  for (const [index, name] of [[0, 'overview'], [1, 'timeline'], ['Cookies', 'cookies-headers']]) {
    await win.webContents.executeJavaScript(typeof index === 'number' ? `document.querySelectorAll('.nav button')[${index}].click()` : `[...document.querySelectorAll('.nav button')].find((b) => b.textContent.startsWith(${JSON.stringify(index)})).click(); [...document.querySelectorAll('.main h2')].find((x) => x.textContent.startsWith('ETags'))?.scrollIntoView()`); await wait(index === 1 ? 2000 : 400);
    const file = path.join(root, `viewer-${name}.png`); fs.writeFileSync(file, (await win.capturePage()).toPNG()); shots.push(file);
  }
  // Overview with the first finding marked reviewed (struck through, count updated), day and night.
  await win.webContents.executeJavaScript(`document.querySelectorAll('.nav button')[0].click()`); await wait(300);
  await win.webContents.executeJavaScript(`document.querySelector('.review-toggle') && document.querySelector('.review-toggle').click()`); await wait(300);
  { const file = path.join(root, 'viewer-overview-reviewed.png'); fs.writeFileSync(file, (await win.capturePage()).toPNG()); shots.push(file); }
  await win.webContents.executeJavaScript(`document.documentElement.setAttribute('data-theme','dark'); window.FWRViewer.render()`); await wait(300);
  { const file = path.join(root, 'viewer-overview-reviewed-dark.png'); fs.writeFileSync(file, (await win.capturePage()).toPNG()); shots.push(file); }
  await win.webContents.executeJavaScript(`document.querySelector('.review-toggle[aria-pressed=true]') && document.querySelector('.review-toggle[aria-pressed=true]').click(); document.documentElement.removeAttribute('data-theme'); window.FWRViewer.render()`); await wait(300);
  // The ETag table scrolled to its right edge: wide tables scroll inside their section instead of clipping.
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.nav button')].find((b) => b.textContent.startsWith('Cookies')).click()"); await wait(400);
  await win.webContents.executeJavaScript(`(() => { const h2 = [...document.querySelectorAll('.main h2')].find((x) => x.textContent.startsWith('ETags')); const wrap = h2 && h2.closest('.head') ? h2.closest('.head').nextElementSibling.querySelector('.table-scroll') : document.querySelector('.table-scroll'); if (wrap) { wrap.scrollIntoView(); wrap.scrollLeft = wrap.scrollWidth; } })()`); await wait(300);
  { const file = path.join(root, 'viewer-cookies-headers-scrolled.png'); fs.writeFileSync(file, (await win.capturePage()).toPNG()); shots.push(file); }
  // Night theme: same views with the theme forced dark.
  for (const [index, name] of [[0, 'overview'], [1, 'timeline']]) {
    await win.webContents.executeJavaScript(`document.documentElement.setAttribute('data-theme','dark'); document.querySelectorAll('.nav button')[${index}].click()`); await wait(400);
    const file = path.join(root, `viewer-${name}-dark.png`); fs.writeFileSync(file, (await win.capturePage()).toPNG()); shots.push(file);
  }
  console.log(JSON.stringify({ ok: true, shots }));
  win.destroy(); app.quit(); process.exit(0);
})().catch((error) => { console.error(error.stack || error); try { app.quit(); } catch (_) { } process.exit(1); });
