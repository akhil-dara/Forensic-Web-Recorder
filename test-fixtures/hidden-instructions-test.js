'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// From live ClickFix sites visited without a click (a public sandbox's listing of sites tagged etherhiding and clickfix).
// A. A kit that has loaded but shown only its fake check box: the steps ("Press and hold the Windows key + R ... press Ctrl + V ...
//    press Enter") are in an element that is not displayed, and in the kit's script beside the call that writes the clipboard. The
//    scan of displayed text reports the check box and not the steps (calguns.net, aironevirtual.com), or nothing (navyseals.com).
//    Expected: lure-text-detected for the check box only; lure-text-in-markup for the script (clipboard_write_in_same_script) and
//    for the element text; the observation "ClickFix instructions in the markup ..., not on screen" at high weight; no clipboard
//    write happened (nothing was clicked).
// B. A fake check page put on screen in a frame from another site, in a document that never finishes arriving, shortly before the
//    case is finished (thevona.com showed one from js-static.world 28.5 s after loading; the run ended two seconds later and the
//    frame's text was never scanned: no DOMContentLoaded, no load, no root element to watch when the hook was installed).
//    Expected: lure-text-detected from that frame before the case ends.
// Loopback only; nothing is clicked.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..'); const NL = String.fromCharCode(10);
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const KIT = ['<script>', "var l = { en: { nr: \"I'm not a robot\", t: 'Complete these Verification Steps', s1: 'Press and hold the Windows key, then press X', s2: 'Terminal (PowerShell)', s3: '<b>Ctrl + V</b>', s4: '<b>Enter</b>', priv: 'Privacy', terms: 'Terms' } };",
  "function copyIt(t) { var a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;'; document.body.appendChild(a); a.focus(); a.select(); document.execCommand('copy'); document.body.removeChild(a); }",
  "document.getElementById('box').addEventListener('click', function () { copyIt('echo made-up-and-never-run'); document.getElementById('steps').style.display = 'block'; });", '// ' + 'padding so that the script is of a kit\'s size. '.repeat(8), '</script>'].join(NL);
const PAGE_A = '<!doctype html><html><head><title>Forum</title></head><body><h1>Forum</h1><p>Ordinary text of a forum page, with threads and posts listed below it.</p><div id="box" style="border:1px solid #888;padding:12px;width:260px">I\'m not a robot <small>reCAPTCHA</small></div>'
  + '<div id="steps" style="display:none"><p>Complete these Verification Steps</p><ol><li>Press and hold the Windows key + R</li><li>In the verification window, press Ctrl + V</li><li>To finish, press Enter</li></ol></div>' + NL + KIT + '</body></html>';
function run(id, loadMs) { return new Promise((resolve, reject) => { const open = [];
  const other = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.write('<!doctype html><html><head><title>Just a moment...</title></head><body><h1>shop.example</h1><h2>Performing security verification</h2><p>This website uses a security service to protect against malicious bots.</p><p>Ray ID: 0123456789abcdef</p><p>Performance and Security by Cloudflare</p>' + ' '.repeat(2048)); open.push(s); /* never ended: the document keeps arriving */ });
  other.listen(0, '127.0.0.2', () => { const X = 'http://127.0.0.2:' + other.address().port;
    const PAGE_B = '<!doctype html><html><head><title>Shop</title></head><body><h1>Shop</h1><p>An ordinary page.</p><script>setTimeout(function () { var f = document.createElement("iframe"); f.title = "security verification"; f.src = "' + X + '/embed"; f.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;background:#fff"; document.body.appendChild(f); }, ' + (loadMs - 900) + ');</script></body></html>';
    const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(id === 'A' ? PAGE_A : PAGE_B); });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'hidden-instructions-' + id, url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_DOWNLOADS: 'block', FWR_LURE_LOAD_MS: String(loadMs) };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; }); child.on('error', reject);
      child.on('exit', (code) => { open.forEach((s) => { try { s.destroy(); } catch (_) { /* closed */ } }); srv.close(); other.close(); try { assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written'); const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]);
        const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(NL).filter(Boolean).map(JSON.parse); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const M = require('../lib/case-model'); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev;
        resolve({ dir, ev, obs: M.deriveObservations(mod, es, M.extractIndicators(mod, es)) }); } catch (e) { reject(e); } }); }); }); }); }

(async () => {
  const a = await run('A', 9000); const shown = a.ev.filter((e) => e.type === 'lure-text-detected').flatMap((e) => e.families || []); const mk = a.ev.filter((e) => e.type === 'lure-text-in-markup');
  assert.ok(shown.includes('fake-captcha') && !shown.includes('clickfix-instructions'), 'A: the check box is on screen, the steps are not: ' + JSON.stringify(shown));
  const sc = mk.find((e) => e.where === 'script code'); const el = mk.find((e) => e.where === 'element text'); assert.ok(sc && sc.clipboard_write_in_same_script === true && sc.script_chars > 600 && /Ctrl \+ V/.test(sc.matches[0].text), 'A: the kit\'s script is found in the snapshot, with its clipboard write: ' + JSON.stringify(mk.map((e) => [e.where, e.clipboard_write_in_same_script, e.matches[0].text.slice(0, 60)])));
  assert.ok(el && /Windows key \+ R/.test(el.matches[0].text) && el.snapshot_artifact_id, 'A: and the steps in the text of an element that is not displayed'); assert.equal(mk.length, 2, 'A: each is journaled once, whatever the number of snapshots: ' + mk.length);
  assert.ok(!a.ev.some((e) => /^clipboard-write/.test(e.type)), 'A: nothing was written to the clipboard (nothing was clicked)');
  const o = a.obs.filter((x) => x.id === 'clickfix-instructions-in-markup'); assert.ok(o.length === 1 && o[0].weight === 'high' && /not on screen$/.test(o[0].title) && /the same script writes to the clipboard/.test(o[0].detail) && /a check box or challenge wording was displayed/.test(o[0].detail), 'A: the observation: ' + JSON.stringify(o.map((x) => [x.weight, x.title, x.detail.slice(0, 200)])));
  assert.ok(!a.obs.some((x) => x.id === 'clickfix-instructions'), 'A: no observation says the steps were displayed'); assert.equal((await verifyCase(a.dir)).valid, true, 'A: the case verifies');
  const b = await run('B', 9000); const fr = b.ev.filter((e) => e.type === 'lure-text-detected' && e.frame !== 'top'); const leave = b.ev.find((e) => e.type === 'finish-page-left');
  assert.ok(fr.length >= 1 && fr.some((e) => (e.families || []).includes('fake-cloudflare') && /127\.0\.0\.2/.test(e.frame_url || e.origin || '')), 'B: the frame\'s text is scanned though its document never finished and the case ended soon after it appeared: ' + JSON.stringify(b.ev.filter((e) => e.type === 'lure-text-detected').map((e) => [e.frame, e.families])) + ' frame events ' + b.ev.filter((e) => /127\.0\.0\.2/.test(e.frame_url || '')).length);
  assert.ok(b.obs.some((x) => /^fake-cloudflare-page$|^fake-captcha-lure$|^cloudflare-challenge-page$/.test(x.id)), 'B: and the case model reports it: ' + JSON.stringify(b.obs.map((x) => x.id))); assert.equal((await verifyCase(b.dir)).valid, true, 'B: the case verifies');
  console.log(JSON.stringify({ ok: true, test: 'ClickFix instructions in markup that is not on screen, and a lure in a frame that appears just before finish', markup_events: mk.length, frame_lure_after_leave: leave ? fr[0].event_sequence > leave.event_sequence : null }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
