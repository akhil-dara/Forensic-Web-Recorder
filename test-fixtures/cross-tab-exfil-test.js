'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed text that leaves from another tab. A page takes what was typed into its password field and opens a new window whose address
// carries it (window.open on a click, so the browser allows it): the request belongs to the new tab, not to the tab the text was
// typed in. Previously, typed sensitive text was compared only with requests from the tab it was typed in, so this was not found.
// The same click also encrypts the value with Web Crypto and opens a second window whose address carries the encrypted bytes.
// Expected: typed-secret-sent citing the new tab's request for /hit/pop, and one for /hit/enc citing the encrypt call, naming the tab the text was typed in (tab_id) and the
// tab the request came from (request_tab_id); no finding holds the value (the new tab's own records keep the address the page wrote). Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Tab3-Test@Key'; // made up

const PAGE = `<!doctype html><html><body style="font:16px sans-serif">
<input id="p" type="password" name="password" aria-label="Password" style="width:300px"><br><br>
<label style="display:inline-flex;gap:8px;align-items:center;padding:14px;border:1px solid #888"><input type="checkbox" id="checkbox-verify" style="width:24px;height:24px"> Verify you are human</label>
<script>document.getElementById('checkbox-verify').addEventListener('click', async function () { var v = document.getElementById('p').value; window.open('/hit/pop?p=' + encodeURIComponent(v), '_blank');
  var S = crypto.subtle; var k = await S.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']); var iv = crypto.getRandomValues(new Uint8Array(12)); var ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv: iv }, k, new TextEncoder().encode(v)));
  var s = ''; for (var i = 0; i < ct.length; i++) s += String.fromCharCode(ct[i]); window.open('/hit/enc?d=' + encodeURIComponent(btoa(s)), '_blank'); });</script>
</body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = new Map();
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { hits.set(q.url.split('?')[0], q.url); s.setHeader('content-type', 'text/html'); return s.end('<!doctype html><p>thanks</p>'); }
      s.end('');
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'cross-tab-exfil', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_AFTER_TYPE_MS: '1500', FWR_LURE_AFTER_CLICK_MS: '5000', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.ok(/typing a \d+-character test value into password field/.test(log), 'the driver typed into the password field: ' + log.slice(-1500));
  assert.ok(hits.has('/hit/pop') && hits.get('/hit/pop').includes(encodeURIComponent(SECRET)), 'the new window asked for the address carrying the value: ' + JSON.stringify([...hits]) + log.slice(-800));
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e]));
  const req = ev.find((e) => e.type === 'network-request' && /\/hit\/pop\?/.test(e.url || '')); assert.ok(req, 'the new window’s request is journaled');
  const typedTab = (ev.find((e) => e.type === 'input' && e.field && e.field.type === 'password') || {}).tab_id; assert.ok(typedTab && req.tab_id && typedTab !== req.tab_id, 'the request came from another tab: ' + typedTab + ' / ' + req.tab_id);
  const sent = ev.filter((e) => e.type === 'typed-secret-sent' && byId.get(e.ref_event_id) && /\/hit\/pop/.test(byId.get(e.ref_event_id).url || ''));
  assert.ok(sent.length >= 1, 'typed-secret-sent cites the new tab’s request: ' + JSON.stringify(ev.filter((e) => e.type === 'typed-secret-sent')));
  assert.ok(sent.some((e) => e.whole_value === true && e.tab_id === typedTab && e.request_tab_id === req.tab_id && /another tab/.test(e.note)), 'it names both tabs: ' + JSON.stringify(sent));
  // The same click encrypts the value with Web Crypto and opens another window with the encrypted bytes in its address
  const encReq = ev.find((e) => e.type === 'network-request' && /[/]hit[/]enc[?]/.test(e.url || '')); assert.ok(encReq && encReq.tab_id !== typedTab, 'the second window’s request is journaled under its own tab');
  const encSent = ev.filter((e) => e.type === 'typed-secret-sent' && e.ref_event_id === encReq.event_id);
  assert.ok(encSent.some((e) => e.whole_value === true && e.tab_id === typedTab && e.request_tab_id === encReq.tab_id && e.encrypt_event_id && /Web Crypto [(]AES-GCM[)]/.test(e.encoding) && /another tab/.test(e.note)), 'the encrypted value sent from another tab is found, citing the encrypt call: ' + JSON.stringify(ev.filter((e) => e.type === 'typed-secret-sent').map((e) => [e.request_tab_id, e.encoding, e.ref_event_id])));
  // the page put the value in the new window's address, so that tab's own records (its requests, and every event's page address) carry it
  // as the page wrote it; the recorder's findings about the typing must not
  const findings = ev.filter((e) => /^typed-(secret-sent|value-hash-sent|text-encrypted|text-stored)$/.test(e.type)); assert.ok(findings.length && findings.every((e) => !JSON.stringify(e).includes(SECRET.slice(0, 9)) && !JSON.stringify(e).includes(encodeURIComponent(SECRET).slice(0, 9))), 'no finding holds the value');
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typed text sent from another tab', sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
