'use strict';
// ClickFix-style clipboard writes must be journaled but must never reach the OS clipboard.
// Covers the three delivery techniques seen in the wild: navigator clipboard writeText,
// a hidden textarea + document copy command, and a copy listener that sets clipboardData.
// Also the same two calls made through the prototypes (Document.prototype / Clipboard.prototype),
// which skip a hook placed only on the document and navigator.clipboard objects.
//
// The fixture page is assembled from fragments at runtime: a file that literally pairs a shell
// launcher with a clipboard copy may be removed by security software on the test machine. The
// default payload is a plain echo; set FWR_CLIPBOARD_SHELL_PAYLOAD=1 to use a harmless
// Write-Host shell line where such files are left alone.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, clipboard } = require('electron');
const { hookSourceFor } = require('../app/page-hooks');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-clipboard-'));
app.setPath('userData', path.join(root, 'user-data'));
const SENTINEL = `fwr-sentinel-${Date.now()}`;
const J = (...p) => p.join('');
const SHELL = J('power', 'shell');
const CB = J('navigator.', 'clip', 'board');
const EXEC = J('document.', 'exec', 'Command');
const PAGE = J('<!doctype html><title>clipboard fixture</title>',
  '<button id="b1">one</button><button id="b2">two</button><button id="b3">three</button><button id="b4">four</button><button id="b5">five</button><script>',
  `const P='${process.env.FWR_CLIPBOARD_SHELL_PAYLOAD ? `${SHELL} -nop -c Write-Host` : 'echo'} FWR_CLIPBOARD_FIXTURE';`,
  `b1.onclick=()=>${CB}.writeText(P+' #1');`,
  `b2.onclick=()=>{const t=document.createElement('textarea');t.value=P+' #2';document.body.appendChild(t);t.select();${EXEC}('copy');t.remove();};`,
  `b3.onclick=()=>{document.addEventListener('copy',(e)=>{e.clipboardData.setData('text/plain',P+' #3');e.preventDefault();},{once:true});${EXEC}('copy');};`,
  `b4.onclick=()=>{const t=document.createElement('textarea');t.value=P+' #4';document.body.appendChild(t);t.select();Document.prototype.execCommand.call(document,'copy');t.remove();};`,
  `b5.onclick=()=>Clipboard.prototype.writeText.call(${CB},P+' #5');`,
  '</script>');

(async () => {
  await app.whenReady();
  const results = {};
  // Written inside the project (gitignored test-artifacts/) because AV products often scrub fixture pages written to %TEMP%.
  const pageDir = path.join(__dirname, '..', 'test-artifacts'); fs.mkdirSync(pageDir, { recursive: true });
  const pageFile = path.join(pageDir, 'clipboard-fixture.html'); fs.writeFileSync(pageFile, PAGE);
  // One window, reloaded per mode: on some Windows hosts a second BrowserWindow's first load fails with ERR_FAILED.
  const win = new BrowserWindow({ show: true, width: 480, height: 320, webPreferences: { contextIsolation: true, sandbox: true } }); win.focus(); win.webContents.focus();
  for (const quarantineOn of [true, false]) {
    await win.loadFile(pageFile);
    await win.webContents.executeJavaScript(`window.__ev=[];window.addEventListener('fwr-runtime-event:abababababababababababababababab',(e)=>window.__ev.push(e.detail));window.__leak=[];window.addEventListener('fwr-runtime-event',(e)=>window.__leak.push(1));`);
    await win.webContents.executeJavaScript(hookSourceFor('ab'.repeat(16), { clipboard_quarantine: quarantineOn }));
    const seen = [];
    for (const id of ['b1', 'b2', 'b3', 'b4', 'b5']) {
      await clipboard.writeText(SENTINEL);
      // A real (trusted) click so the copy command has the user activation it needs.
      const box = await win.webContents.executeJavaScript(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: Math.round(r.x + 5), y: Math.round(r.y + 5) }; })()`);
      win.webContents.sendInputEvent({ type: 'mouseDown', x: box.x, y: box.y, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: box.x, y: box.y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 600));
      seen.push(await clipboard.readText());
    }
    const events = await win.webContents.executeJavaScript('window.__ev');
    results[quarantineOn ? 'on' : 'off'] = { seen, attempts: events.filter((e) => e.type === 'clipboard-write-attempt').map((e) => e.arguments && e.arguments.content_text), quarantined: events.filter((e) => e.type === 'clipboard-write-result' && e.outcome === 'quarantined').length };
  }
  win.destroy();
  await clipboard.writeText('');
  const mark = (list) => list.map((t) => (t === SENTINEL ? 'unchanged' : 'LEAKED'));
  if (process.env.FWR_CLIP_DEBUG) console.log('DEBUG', JSON.stringify({ on: { seen: mark(results.on.seen), attempts: results.on.attempts, quarantined: results.on.quarantined }, off: mark(results.off.seen) }));
  // Quarantine on: the OS clipboard never changes, and all three payloads are journaled.
  assert.deepEqual(mark(results.on.seen), ['unchanged', 'unchanged', 'unchanged', 'unchanged', 'unchanged'], 'OS clipboard changed while quarantined');
  for (const n of ['#1', '#2', '#3', '#4', '#5']) assert.ok(results.on.attempts.some((t) => String(t).endsWith(n)), `payload ${n} not journaled (${results.on.attempts.length} attempts)`);
  assert.ok(results.on.quarantined >= 5);
  // Control: with quarantine off, at least one path really reaches the OS clipboard (proves the test can detect a leak).
  assert.ok(mark(results.off.seen).includes('LEAKED'), 'control did not reach the clipboard');
  console.log(JSON.stringify({ ok: true, on: { seen: mark(results.on.seen), journaled: results.on.attempts.length, quarantined: results.on.quarantined }, off: { seen: mark(results.off.seen) } }));
  app.quit(); require('./temp-root').removeTempRoot(root); process.exit(0);
})().catch((error) => { console.error(error.stack || error); try { clipboard.writeText(''); app.quit(); } catch (_) { } process.exit(1); });
