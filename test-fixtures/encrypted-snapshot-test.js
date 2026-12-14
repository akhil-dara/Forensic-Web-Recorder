'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A page that encrypts a snapshot of itself before uploading it. The recorder recognised page HTML, a serialized page
// tree or session-replay events in what a page sends, as written, compressed or base64; encrypted, the upload is noise, and the
// encrypt call was journaled with its sizes only (its output was compared only with typed text). The recorder now reads, in memory,
// what each followed encrypt call was given: when it is page HTML, a serialized page tree or session-replay events, the call's event
// says so (input_is), and the output is looked for in what the page sends, as for typed text. The page here, with no typing:
//  1. encrypts '<!doctype html>' + its own outerHTML with AES-GCM and sends the result as base64 in a JSON body (/hit/html),
//  2. encrypts a serialized page tree (rrweb's full snapshot shape) with AES-CBC and sends the IV then the ciphertext as raw bytes
//     (/hit/dom),
//  3. encrypts an unrelated sentence and sends that (/hit/neg).
// Expected: web-crypto-encrypt for each call, the first two with input_is; encrypted-page-content-sent for /hit/html (base64) and
// /hit/dom (raw bytes after the 16-byte IV), each citing its call and request; nothing for /hit/neg; the case model counts both as
// page content sent, encrypted; no event holds the page's text. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const MARK = 'Quarterly statement for account holder Rowan Example'; // made up page text

const rows = []; for (let i = 0; i < 20; i++) rows.push(`<tr><td>Line ${i}</td><td>${(i * 37.5).toFixed(2)}</td></tr>`);
const PAGE = `<!doctype html><html><head><title>Statement</title></head><body><h1>${MARK}</h1><table>${rows.join('')}</table>
<script>
function b64(u) { var s = ''; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }
async function enc(alg, text) { var key = await crypto.subtle.generateKey({ name: alg, length: 256 }, false, ['encrypt']); var iv = crypto.getRandomValues(new Uint8Array(alg === 'AES-GCM' ? 12 : 16));
  var ct = new Uint8Array(await crypto.subtle.encrypt({ name: alg, iv: iv }, key, new TextEncoder().encode(text))); return { iv: iv, ct: ct }; }
window.addEventListener('load', function () { setTimeout(async function () {
  var a = await enc('AES-GCM', '<!doctype html>' + document.documentElement.outerHTML);
  await fetch('/hit/html', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ iv: b64(a.iv), d: b64(a.ct) }) });
  var nodes = []; document.querySelectorAll('td').forEach(function (td, i) { nodes.push({ type: 2, tagName: 'td', attributes: {}, childNodes: [{ type: 3, textContent: td.textContent, id: 1000 + i }], id: 500 + i }); });
  var snap = JSON.stringify({ type: 2, data: { node: { type: 0, childNodes: [{ type: 2, tagName: 'html', attributes: {}, childNodes: [{ type: 2, tagName: 'body', attributes: {}, childNodes: nodes, id: 3 }], id: 2 }], id: 1 }, initialOffset: { left: 0, top: 0 } }, timestamp: Date.now() });
  var b = await enc('AES-CBC', snap); var body = new Uint8Array(b.iv.length + b.ct.length); body.set(b.iv, 0); body.set(b.ct, b.iv.length);
  await fetch('/hit/dom', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: body });
  var c = await enc('AES-GCM', 'an unrelated sentence, not the page, that the page encrypts and sends for some other reason entirely');
  await fetch('/hit/neg', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ d: b64(c.ct) }) });
}, 300); });
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = new Map();
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url.split('?')[0], Buffer.concat(b)); s.end('ok'); }); return; }
      s.end('');
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'encrypted-snapshot', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '5000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.deepEqual([...hits.keys()].sort(), ['/hit/dom', '/hit/html', '/hit/neg'], 'the server got the three requests');
  for (const [u, b] of hits) assert.ok(!b.includes(MARK), u + ': the page text is not readable in what was sent');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  const calls = ev.filter((e) => e.type === 'web-crypto-encrypt' && e.page_url && /127\.0\.0\.1/.test(e.page_url));
  assert.equal(calls.length, 3, 'one event per encrypt call: ' + JSON.stringify(calls.map((e) => [e.algorithm, e.input_is])));
  assert.deepEqual(calls.map((e) => e.input_is || null), ['an HTML document', 'a serialized page tree (DOM)', null], 'what each call was given is named when it is the page: ' + JSON.stringify(calls.map((e) => e.input_is)));
  const sent = ev.filter((e) => e.type === 'encrypted-page-content-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), enc: e.encoding, kind: e.content_kind, call: (byId.get(e.encrypt_event_id) || {}).algorithm }));
  assert.ok(sent.some((f) => f.at === '/hit/html' && f.kind === 'an HTML document' && /^base64/.test(f.enc) && /AES-GCM/.test(f.call)), 'the encrypted page HTML sent as base64 is found: ' + JSON.stringify(sent));
  assert.ok(sent.some((f) => f.at === '/hit/dom' && f.kind === 'a serialized page tree (DOM)' && /raw bytes, as the call returned them, after 16 other bytes/.test(f.enc) && /AES-CBC/.test(f.call)), 'the encrypted page tree sent as raw bytes after its IV is found: ' + JSON.stringify(sent));
  assert.ok(!sent.some((f) => f.at === '/hit/neg'), 'the unrelated encryption is not reported: ' + JSON.stringify(sent));
  assert.ok(!ev.some((e) => /crypto|encrypted/.test(e.type) && JSON.stringify(e).includes(MARK)), 'no encrypt or finding event holds what the call was given (the page text is in the page DOM records, as for any page)');
  const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] });
  const pcs = M.deriveCaptureChannels(mod, mod.events || ev).page_content_sent.filter((p) => /hit\/(html|dom)/.test(p.url));
  assert.deepEqual(pcs.map((p) => p.kind).sort(), ['dom-tree', 'html'], 'the case model counts both as page content sent: ' + JSON.stringify(pcs));
  assert.ok(pcs.every((p) => /encrypted in the page with Web Crypto/.test(p.encoding)), 'and says they were encrypted first: ' + JSON.stringify(pcs.map((p) => p.encoding)));
  const obs = M.deriveObservations(mod, ev).filter((o) => o.id === 'page-content-sent'); assert.ok(obs.some((o) => /Page HTML sent to 127\.0\.0\.1/.test(o.title) && /encrypted/.test(o.detail)), 'the observation says so: ' + JSON.stringify(obs.map((o) => [o.title, o.detail])));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'a page snapshot encrypted before upload', calls: calls.length, sent: sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
