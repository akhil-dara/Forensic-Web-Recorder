'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Content that a page shows by itself. A DOM snapshot is taken at a load, an in-page navigation, the first input into a
// sensitive field and after a click or another action. A page that puts a second step on the screen by itself
// (a script that polls and then shows a form, a timer, a message from a server) does none of these: what it showed in between was
// not snapshotted, and when it is gone again by finish no snapshot ever held it, so the case has no copy of it and text of it that
// a script sent is not known to be the page's.
// A. The page loads with a short text. Nobody touches it. After 4 s a script inserts a second step (a paragraph and a form with a
//    field); a second later it sends that step's text to another site (127.0.0.2, while the page is 127.0.0.1); after 11 s it takes
//    the step away again. All the while a clock on the page changes a few characters three times a second.
//    Expected: the mutation summary says how much text and how many fields were added (as counts); one DOM snapshot with the reason
//    page-changed, whose saved HTML holds the second step, and a picture with it; the text sent is found to be the page's
//    (page-text-sent, matched against that snapshot); the clock gives no snapshot; the capture policy says so.
// B. The same page with a picture whose response never ends, so the page never finishes loading; the step is put in after 13 s.
//    Expected: the still-loading snapshot does not hold the step; a page-changed snapshot does.
// C. A page that adds a paragraph every second and a half, twenty times. Expected: two snapshots at once, the third no sooner than
//    8 s after the second and a fourth no sooner than 16 s after the third: three or four in all, not twenty.
// Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..'); const NL = String.fromCharCode(10);
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const STEP = 'Step two of signing in. We have sent a six-digit code to the phone number that ends in 4421. Enter the code below within five minutes to go on to your accounts. If no code arrives, wait a minute and ask for another one; after three wrong codes the sign-in is stopped for a day and you will need to call the number on the back of your card.';
const stepScript = (X, at) => ['var n = 0; setInterval(function () { n += 1; document.getElementById("clock").textContent = "00:00:" + String(n % 60).padStart(2, "0"); }, 300);',
  'setTimeout(function () { var d = document.createElement("section"); d.id = "step2"; var p = document.createElement("p"); p.textContent = ' + JSON.stringify(STEP) + '; d.appendChild(p); var f = document.createElement("form"); var i = document.createElement("input"); i.name = "code"; i.setAttribute("aria-label", "Code"); f.appendChild(i); d.appendChild(f); document.getElementById("slot").appendChild(d); }, ' + at + ');',
  "setTimeout(function () { fetch('" + X + "/step', { method: 'POST', mode: 'no-cors', body: document.getElementById('step2').innerText }); }, " + (at + 1000) + ');',
  'setTimeout(function () { document.getElementById("step2").remove(); }, ' + (at + 7000) + ');'].join(NL);
const HEAD = '<!doctype html><html><head><title>Sign in</title></head><body><h1>Sign in</h1><p>Please wait while we check your details.</p><p id="clock">00:00:00</p><div id="slot"></div>';
const pages = {
  A: (X) => HEAD + '<script>' + NL + stepScript(X, 4000) + NL + '</script></body></html>',
  B: (X) => HEAD + '<img alt="" src="/never.png" width="10" height="10"><script>' + NL + stepScript(X, 13000) + NL + '</script></body></html>',
  C: () => HEAD + '<script>' + NL + 'var k = 0; var t = setInterval(function () { k += 1; var p = document.createElement("p"); p.textContent = "Paragraph " + k + " that the page adds by itself. " + ' + JSON.stringify('It goes on for some four hundred characters so that each one counts as a change of what the page shows. '.repeat(4)) + '; document.getElementById("slot").appendChild(p); if (k >= 20) clearInterval(t); }, 1500);' + NL + '</script></body></html>' };
function run(id, loadMs) { return new Promise((resolve, reject) => { const hits = new Map(); const open = [];
  const sink = http.createServer((q, s) => { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url, Buffer.concat(b).toString()); s.setHeader('access-control-allow-origin', '*'); s.end('ok'); }); });
  sink.listen(0, '127.0.0.2', () => { const X = 'http://127.0.0.2:' + sink.address().port;
    const srv = http.createServer((q, s) => { if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(pages[id](X)); } if (q.url === '/never.png') { s.setHeader('content-type', 'image/png'); s.write(Buffer.from([0x89, 0x50, 0x4e, 0x47])); open.push(s); return; } s.end('ok'); });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'self-change-snapshot-' + id, url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: String(loadMs) };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('error', reject);
      child.on('exit', (code) => { open.forEach((s) => { try { s.destroy(); } catch (_) { /* closed */ } }); srv.close(); sink.close(); try {
        assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written'); const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]);
        const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(NL).filter(Boolean).map(JSON.parse); const files = fs.readdirSync(path.join(dir, 'artifacts'));
        resolve({ dir, ev, hits, byId: new Map(ev.map((e) => [e.event_id, e])), snaps: ev.filter((e) => e.type === 'dom-snapshot'), html: (e) => fs.readFileSync(path.join(dir, 'artifacts', files.find((x) => x.startsWith(e.sha256))), 'utf8') }); } catch (e) { reject(e); } }); }); }); }); }
const has = (r, e) => /<section id="step2"><p>Step two of signing in/.test(r.html(e)) && /<input name="code"/.test(r.html(e)); // the markup as the DOM holds it: the text alone is also in the page's script

(async () => {
  // A
  const a = await run('A', 20000); const reasons = a.snaps.map((e) => e.reason);
  assert.ok(a.hits.has('/step') && a.hits.get('/step').includes('six-digit code'), 'the page sent the step'); assert.ok(!a.ev.some((e) => /^(click|keydown|input|pointerdown)$/.test(e.type) && e.is_trusted !== false), 'nobody touched the page');
  const changed = a.snaps.filter((e) => e.reason === 'page-changed'); assert.equal(changed.length, 1, 'one snapshot of the page as it changed by itself: ' + JSON.stringify(reasons));
  assert.ok(has(a, changed[0]), 'and it holds the second step'); assert.ok(a.snaps.filter((e) => e !== changed[0]).every((e) => !has(a, e)), 'no other snapshot does (it was gone by finish): ' + JSON.stringify(reasons));
  assert.ok(a.ev.some((e) => e.type === 'screenshot' && e.reason === 'page-changed' && e.event_sequence > changed[0].event_sequence), 'a picture goes with it: ' + JSON.stringify(a.ev.filter((e) => e.type === 'screenshot').map((e) => e.reason)));
  const mut = a.ev.filter((e) => e.type === 'dom-mutation-summary' && e.added_text_chars >= 300); assert.ok(mut.length === 1 && mut[0].added_fields === 1 && typeof mut[0].added_text_chars === 'number', 'the mutation summary counts the text and the field added (its sample of changed elements is as before): ' + JSON.stringify(a.ev.filter((e) => e.type === 'dom-mutation-summary').map((e) => [e.added_text_chars, e.added_fields]).slice(0, 8)));
  const pt = a.ev.filter((e) => e.type === 'page-text-sent'); assert.ok(pt.length === 1 && pt[0].host === '127.0.0.2' && pt[0].other_site === true && pt[0].snapshot_reason === 'page-changed' && /[/]step$/.test((a.byId.get(pt[0].ref_event_id) || {}).url), 'the text sent is found to be the page\'s, by that snapshot: ' + JSON.stringify(pt.map((e) => [e.host, e.snapshot_reason, e.approx_chars])));
  assert.ok(!JSON.stringify(pt).includes('six-digit'), 'the finding does not hold the text');
  const pol = a.ev.find((e) => e.type === 'capture-policy'); assert.ok(pol && JSON.stringify(pol).includes('snapshot_when_page_changes'), 'the capture policy says so');
  const v = await verifyCase(a.dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 400));
  // B: a page that never finishes loading
  const b = await run('B', 26000); const rb = b.snaps.map((e) => e.reason); const still = b.snaps.filter((e) => /^still-loading/.test(e.reason)); const cb = b.snaps.filter((e) => e.reason === 'page-changed');
  assert.ok(cb.length >= 1 && !b.ev.some((e) => e.type === 'page-load-stop' && e.event_sequence < cb[cb.length - 1].event_sequence), 'B: the page had not finished loading when it was snapshotted: ' + JSON.stringify(rb)); assert.ok(still.length >= 1 && still.every((e) => !has(b, e)), 'B: the still-loading snapshot is of the page before the step: ' + JSON.stringify(rb));
  assert.ok(cb.length >= 1 && cb.some((e) => has(b, e)), 'B: a page-changed snapshot holds the step though the page is still loading: ' + JSON.stringify(rb) + ' ' + JSON.stringify(b.ev.filter((e) => e.type === 'dom-mutation-summary').map((e) => [e.ready_state, e.added_text_chars, e.added_fields]).slice(-12)));
  assert.equal((await verifyCase(b.dir)).valid, true, 'B: the case verifies');
  // C: a page that keeps adding
  const c = await run('C', 38000); const cc = c.snaps.filter((e) => e.reason === 'page-changed'); const at = cc.map((e) => Date.parse(e.timestamp_utc)); const asks = c.ev.filter((e) => e.type === 'dom-mutation-summary' && e.added_text_chars >= 300).length;
  assert.ok(asks >= 15, 'C: the page added a paragraph many times: ' + asks); assert.ok(cc.length >= 3 && cc.length <= 4, 'C: three or four snapshots, not one for each: ' + JSON.stringify(c.snaps.map((e) => e.reason)));
  assert.ok(at[2] - at[1] >= 8000, 'C: the third no sooner than 8 s after the second: ' + (at[2] - at[1])); if (at.length > 3) assert.ok(at[3] - at[2] >= 16000, 'C: the fourth no sooner than 16 s after the third: ' + (at[3] - at[2]));
  assert.equal((await verifyCase(c.dir)).valid, true, 'C: the case verifies');
  console.log(JSON.stringify({ ok: true, test: 'a DOM snapshot when a page changes what it shows by itself', snapshots: reasons, still_loading_page: rb, page_that_keeps_adding: { asks, snapshots: cc.length, seconds_apart: at.slice(1).map((t, i) => Math.round((t - at[i]) / 100) / 10) } }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
