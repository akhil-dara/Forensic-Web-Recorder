'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Page markup sent without a doctype or <html> element. The case model counted a body
// as page content sent only when it held <!doctype html> or <html (as written, JSON-escaped, URL-encoded or base64). Markup read
// another way left without them: documentElement.getHTML() (not hooked), a cloned body's outerHTML, and the SVG that DOM-to-image
// libraries (html-to-image, dom-to-image, modern-screenshot toSvg) make, an <svg> whose foreignObject holds the page's XHTML, sent as
// a data:image/svg+xml URL, URL-encoded. The page here, with no typing, sends on load:
//  /hit/gethtml  documentElement.getHTML() as text (it starts at <head>),
//  /hit/clone    JSON {html: document.body.cloneNode(true).outerHTML},
//  /hit/svg      an SVG data URL made as html-to-image's toSvg makes it,
//  /hit/full     the control: '<!doctype html>' + outerHTML.
// Expected: all four counted as page content sent (html), each saying how it was written; a short ordinary request is not counted.
// Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const rows = []; for (let i = 0; i < 30; i++) rows.push(`<li class="row">Item ${i}: <b>${(i * 3.5).toFixed(1)}</b> <span>units</span></li>`);
const PAGE = `<!doctype html><html><head><title>Account</title><style>.row{margin:2px}</style></head><body><h1>Sign in</h1><form><label>User <input name="u"></label><label>Password <input type="password" name="p"></label></form><ul>${rows.join('')}</ul>
<script>
function toSvg(node) { var clone = node.cloneNode(true); clone.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml'); var xhtml = new XMLSerializer().serializeToString(clone);
  var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><foreignObject x="0" y="0" width="100%" height="100%">' + xhtml + '</foreignObject></svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); }
window.addEventListener('load', function () { setTimeout(async function () {
  await fetch('/hit/gethtml', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: document.documentElement.getHTML() });
  await fetch('/hit/clone', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ html: document.body.cloneNode(true).outerHTML }) });
  await fetch('/hit/svg', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ img: toSvg(document.body) }) });
  await fetch('/hit/full', { method: 'POST', headers: { 'content-type': 'text/html' }, body: '<!' + 'doc' + 'type html>' + document.documentElement.outerHTML }); /* written in parts so this script's own text, which is part of the page, holds no doctype */
  await fetch('/hit/small', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: '<b>bold</b> and <body> mentioned in a short note' }) });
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
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'bare-snapshot', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '5000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.deepEqual([...hits.keys()].sort(), ['/hit/clone', '/hit/full', '/hit/gethtml', '/hit/small', '/hit/svg'], 'the server got the five requests');
  assert.ok(!/<html|<!doctype/i.test(hits.get('/hit/gethtml').toString()) && !/<html|<!doctype/i.test(hits.get('/hit/clone').toString()), 'getHTML and the clone carry no <html> or doctype');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] });
  const pcs = M.deriveCaptureChannels(mod, mod.events || ev).page_content_sent.map((p) => ({ at: String(p.url).replace(/^\w+:\/\/[^/]+/, ''), kind: p.kind, enc: p.encoding || '' }));
  const at = (u) => pcs.find((p) => p.at === u);
  for (const u of ['/hit/gethtml', '/hit/clone', '/hit/svg', '/hit/full']) assert.ok(at(u) && at(u).kind === 'html', u + ' is counted as page content sent: ' + JSON.stringify(pcs));
  assert.ok(/without the <html> element/.test(at('/hit/gethtml').enc) && /without the <html> element/.test(at('/hit/clone').enc), 'the markup without <html> says so: ' + JSON.stringify(pcs));
  assert.ok(/SVG image whose foreignObject/.test(at('/hit/svg').enc) && /URL-encoded/.test(at('/hit/svg').enc), 'the SVG snapshot says what it is: ' + JSON.stringify(at('/hit/svg')));
  assert.ok(!at('/hit/small'), 'a short note that mentions a tag is not page content');
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'page markup without <html>, and DOM-to-SVG snapshots, counted as page content sent', counted: pcs.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
