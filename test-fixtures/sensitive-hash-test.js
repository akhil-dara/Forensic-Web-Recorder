'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A sensitive field's value was kept out of the journal, but each input event kept a
// plain SHA-256 of the value as it stood (value_hash), and findings kept the hash of the whole value. A hash of each typed prefix is
// reversed one character at a time (an 18-character password in about a thousand tries), so the journal held the password in all but
// name. And a page that keeps the value attribute in step with what is typed (frameworks do: asos.com and chewy.com search boxes did
// snapshots) put it into every DOM snapshot. The page here mirrors the password field's value into its value attribute,
// has a one-time-code field marked only by autocomplete, and sends the password once typed.
// Expected: no file of the case holds a SHA-256 (whole, or the 12 or 16 characters the viewer shows) of any prefix of the typed value;
// DOM snapshots hold neither the value nor its prefixes in a value attribute, and say how many values they emptied; the password is
// still found leaving (typed-secret-sent), with no hash in the finding; the request is journaled as sent. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const crypto = require('crypto');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Hash9-Leak@Test'; // made up

const PAGE = `<!doctype html><html><body><form>
<input id="u" name="username" aria-label="User name" value="">
<input id="p" type="password" name="password" aria-label="Password" value="" style="width:300px">
<input id="c" name="c1" autocomplete="one-time-code" value="">
</form>
<script>
['p', 'c'].forEach(function (id) { var el = document.getElementById(id); el.addEventListener('input', function () { el.setAttribute('value', el.value); if (id === 'p') { document.body.setAttribute('data-mirror', el.value); try { localStorage.setItem('kl', el.value); } catch (e) {} } }); });
setTimeout(function () { var p = document.getElementById('p'); /* keys as an input method or an emoji give them: not one UTF-16 unit long */ p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Process', code: 'KeyQ', bubbles: true })); p.dispatchEvent(new KeyboardEvent('keydown', { key: String.fromCodePoint(0x1F600), code: 'KeyW', bubbles: true })); p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); }, 300);
var t = setInterval(function () { var v = document.getElementById('p').value; if (v.length < ${SECRET.length}) return; clearInterval(t); fetch('/hit/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ p: v }) }); }, 200);
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = [];
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.push(Buffer.concat(b).toString()); s.end('ok'); }); return; }
      s.end('');
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'sensitive-hash', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '4000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

function filesUnder(dir) { const out = []; for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (fs.statSync(p).isDirectory()) out.push(...filesUnder(p)); else out.push(p); } return out; }

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.ok(hits.some((h) => h.includes(SECRET)), 'the page sent the password');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const pw = ev.filter((e) => e.type === 'input' && e.field && e.field.name === 'password'); assert.ok(pw.length >= SECRET.length - 2, 'typing was recorded: ' + pw.length);
  assert.ok(pw.every((e) => e.field.sensitive === true && e.field.value === undefined && e.field.value_hash === undefined && e.field.value_length > 0), 'sensitive input events hold the length only');
  const synth = ev.filter((e) => e.type === 'keydown' && e.is_trusted === false); assert.equal(synth.length, 3, 'the three dispatched keys are journaled'); assert.deepEqual(synth.map((e) => [e.key, e.code]), [['[REDACTED]', '[REDACTED]'], ['[REDACTED]', '[REDACTED]'], ['Enter', 'Enter']], 'in a sensitive field a key an input method takes and an emoji are withheld with their physical key; a control key is named');
  assert.ok(!ev.some((e) => e.type === 'keydown' && (e.code === 'KeyQ' || e.code === 'KeyW')), 'no physical key of those is journaled');
  const sent = ev.filter((e) => e.type === 'typed-secret-sent'); assert.ok(sent.some((f) => f.whole_value), 'the password is still found leaving: ' + JSON.stringify(sent.map((f) => f.encoding)));
  assert.ok(sent.every((f) => f.value_hash === undefined), 'no finding holds a hash of the value');
  // every SHA-256 of every prefix, whole and as the viewer shortened it, against every file of the case (decompressed where gzip)
  const fnv = (str) => { let h1 = 0x811c9dc5; let h2 = 0x01000193; for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0; h2 = Math.imul(h2 ^ (c >> 8 | c), 0x01000193) >>> 0; } return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0'); };
  const needles = []; for (let k = 1; k <= SECRET.length; k++) { const h = crypto.createHash('sha256').update(SECRET.slice(0, k)).digest('hex'); needles.push(h.slice(0, 12)); if (k >= 4) needles.push(fnv(SECRET.slice(0, k))); }
  // the page also stored each state of the password: those writes are journaled without the page hook's hash of the value
  const writes = ev.filter((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'storage-write' && e.hook_data && e.hook_data.key === 'kl'); assert.ok(writes.length >= 1 && writes.every((e) => e.hook_data.value_hash === undefined && /typed into a sensitive field/.test(e.hook_data.value_hash_withheld || '')), 'storage writes of the typed value keep no hash: ' + JSON.stringify(writes.map((e) => e.hook_data).slice(0, 3)));
  const files = filesUnder(dir); let scanned = 0;
  for (const f of files) { let b = fs.readFileSync(f); if (b[0] === 0x1f && b[1] === 0x8b) { try { b = zlib.gunzipSync(b); } catch (_) { /* not gzip after all */ } } const s = b.toString('latin1').toLowerCase(); scanned += 1; for (const n of needles) assert.ok(!s.includes(n), 'no hash of a typed prefix in ' + path.relative(dir, f)); }
  // DOM snapshots: no value attribute holding the password or a prefix of 4 or more characters; the count of emptied values is said
  const snaps = ev.filter((e) => e.type === 'dom-snapshot'); assert.ok(snaps.length >= 1, 'snapshots were taken');
  assert.ok(snaps.some((e) => e.typed_values_withheld >= 1), 'the copy in a data- attribute is emptied too: ' + JSON.stringify(snaps.map((e) => [e.reason, e.typed_values_withheld])));
  const fin = snaps.filter((e) => e.sensitive_values_withheld >= 1); assert.ok(fin.length >= 1, 'a snapshot taken after typing says it emptied values: ' + JSON.stringify(snaps.map((e) => [e.reason, e.sensitive_values_withheld])));
  for (const sn of snaps) { const f = files.find((x) => path.basename(x).startsWith(sn.sha256)); assert.ok(f, 'snapshot artifact ' + sn.artifact_id); const html = fs.readFileSync(f, 'utf8'); assert.ok(!html.includes(SECRET.slice(0, 4)), 'no part of the password in snapshot ' + sn.reason); assert.ok(/<input[^>]*id="p"[^>]*value=""/.test(html) || !/id="p"[^>]*value=/.test(html), 'the password field’s value attribute is empty in ' + sn.reason); }
  const login = ev.find((e) => e.type === 'network-request' && /\/hit\/login/.test(e.url || '')); assert.ok(login && String(login.post_data || '').includes(SECRET), 'the request is journaled as sent: it is the evidence');
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'no reversible hash of a sensitive value, and no typed value in DOM snapshots', files: scanned, inputs: pw.length, snapshots: snaps.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
