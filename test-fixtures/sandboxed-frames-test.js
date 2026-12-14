'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Frames sandboxed without allow-scripts. The page hook watches window.open called from inside the page's frames (a page can call
// open from a blank frame it made, to get around the hooks), and the page preload attaches listeners in them. Taking the window of a
// frame that may not run script makes Chromium try to start script there and log "Blocked script execution in 'about:blank' because
// the document's frame is sandboxed": previously a page with such frames (ad slots often are) filled the case's console with
// messages the recorder caused (seen on 67 of 537 earlier real-site cases). Frames sandboxed with allow-same-origin but
// without allow-scripts (as on zendesk.com) are made at once and every 400 ms, and the page writes text into them. DevTools adds
// the hook to those documents too, and Chromium refused every callback the hook set there, logging the message for each one; the
// hook now installs nothing in such a document. Expected: no such message; a blank frame that may run script is still watched
// (window.open from it is recorded as window-open-call); lure text written into a script-less frame is still found by the page
// around it (lure-text-detected). A frame from another site (localhost, while the page is 127.0.0.1, so in its own process) does the
// same inside itself, and a page from that site is loaded in a frame sandboxed without any allow flag (one written in the page, one
// made by script and then sent there, as an ad tag does). The page also sends a request with fetch taken from a script-less frame,
// as scripts that take built-in functions from such a frame do: the hook does not see that call, the network journal holds the
// request. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const INNER = `<!doctype html><p>inner</p><script>var k = 0; var made = []; var g = setInterval(function () { if (made.length < 3) { var x = document.createElement('iframe'); x.setAttribute('sandbox', 'allow-same-origin'); document.body.appendChild(x); made.push(x); }
  made.forEach(function (x) { try { var p = x.contentDocument.createElement('p'); p.textContent = 'inner tick ' + k; x.contentDocument.body.appendChild(p); } catch (e) {} }); if (++k >= 12) clearInterval(g); }, 400);</script>`;
const PAGE = (port) => `<!doctype html><html><body><p>frames</p><iframe src="http://localhost:${port}/inner"></iframe><iframe sandbox src="http://localhost:${port}/plain"></iframe>
<script>setTimeout(function () { var s = document.createElement('iframe'); s.setAttribute('sandbox', ''); document.body.appendChild(s); s.src = 'http://localhost:${port}/plain'; }, 1200);</script>
<iframe sandbox src="about:blank"></iframe><iframe sandbox></iframe><iframe sandbox="allow-forms allow-popups"></iframe><iframe sandbox="allow-scripts" srcdoc="<p>may run script</p>"></iframe><iframe id="so" sandbox="allow-same-origin allow-scripts" srcdoc="<input id=q>"></iframe>
<iframe sandbox="allow-same-origin" src="about:blank"></iframe>
<script>var k = 0; var made = []; var g = setInterval(function () { if (made.length < 5) { var x = document.createElement('iframe'); x.setAttribute('sandbox', 'allow-same-origin'); document.body.appendChild(x); made.push(x); }
  made.forEach(function (x) { try { var d = x.contentDocument; var p = d.createElement('p'); p.textContent = 'tick ' + k; p.setAttribute('title', 't' + k); d.body.appendChild(p); } catch (e) {} });
  if (k === 4) { try { made[0].contentDocument.body.innerText = 'Verify you are human. 1. Press Win + R 2. Press Ctrl + V then Enter'; } catch (e) {} }
  if (++k >= 12) clearInterval(g); }, 400);</script>
<script>var nf = document.createElement('iframe'); nf.setAttribute('sandbox', 'allow-same-origin'); document.body.appendChild(nf); setTimeout(function () { try { nf.contentWindow.fetch('/hit/native-frame', { method: 'POST', body: 'nf' }); } catch (e) {} }, 2000);</script>
<script>var f = document.createElement('iframe'); document.body.appendChild(f); setTimeout(function () { try { f.contentWindow.open('/hit/from-frame', '_blank'); } catch (e) {} }, 1800);</script>
</body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    let innerHits = 0; let plainHits = 0; const srv = http.createServer((q, s) => { if (q.url === '/inner') innerHits++; if (q.url === '/plain') plainHits++; s.setHeader('content-type', 'text/html'); s.end(q.url === '/' ? PAGE(srv.address().port) : q.url === '/inner' ? INNER : '<p>ok</p>'); });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'sandboxed-frames', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '5000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, innerHits, plainHits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, innerHits, plainHits } = await run(); assert.ok(innerHits >= 1 && plainHits >= 1, 'the frames from another site were loaded');
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const blocked = ev.filter((e) => /Blocked script execution/.test(String(e.message || e.text || '')));
  const opens = ev.filter((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'window-open-call' && /from-frame/.test(String((e.hook_data || {}).url || '')));
  assert.ok(opens.length >= 1, 'window.open from a blank frame the page made is still recorded: ' + JSON.stringify(opens.map((e) => e.hook_data)));
  const lure = ev.filter((e) => (e.type === 'lure-text-detected' || (e.type === 'main-world-hook-event' && e.hook_event_name === 'lure-text-detected')) && JSON.stringify(e).indexOf('clickfix-instructions') >= 0);
  assert.ok(lure.length >= 1, 'lure text written into a frame sandboxed without allow-scripts is still found by the page around it');
  const nfReq = ev.filter((e) => e.type === 'network-request' && /[/]hit[/]native-frame/.test(String(e.url || '')));
  assert.ok(nfReq.length >= 1, 'a request sent with fetch taken from a script-less frame is in the network journal');
  assert.equal(blocked.length, 0, 'the recorder caused no "Blocked script execution" message: ' + blocked.length + ' ' + JSON.stringify(blocked.slice(0, 2).map((e) => e.type)));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'sandboxed frames: no console noise from the recorder, blank frames still watched', opens: opens.length, lure: lure.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
