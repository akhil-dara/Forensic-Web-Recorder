'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A page snapshot sent as a fragment or in pieces. The recorder recognised page HTML in
// what a page sends by its outer tags (a doctype, <html>, or <body>...</body>), in bodies of 2,048 characters or more; and text
// shown on a page only as runs of visible text. So a script that sends document.body.innerHTML, a form's markup, or the document
// cut into pieces left nothing: a piece has no outer tag, and its text is broken up by tags.
// The page here (127.0.0.1) is a form with little visible text. Its script sends to another site (localhost): the body's markup in
// JSON; the document in four pieces in JSON; a form's markup, base64, in JSON; a piece URL-encoded in a form body. And three
// requests that must give nothing: a long JSON state with no markup, markup that is not this page's, and one short tag.
// Expected: page-markup-sent for seven of the eight real sends (matched in memory against the recorder's own DOM snapshot of the
// page, the events holding no markup); the fourth piece of the document holds the page's own inline script and little else, and the
// contents of script and style elements are not compared, so it gives nothing; none for the three others; the case model lists the
// seven as page content sent. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const FIELDS = ['Account number', 'Sort code', 'Card number', 'Expiry', 'Name on card', 'Billing postcode'].map((l, i) => `<div class="form-row field-${i}"><label for="f${i}" class="lbl">${l}</label><input id="f${i}" name="f${i}" type="text" class="form-control input-lg" data-validate="required" data-step="${i}"></div>`).join('');
const ROWS = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<tr class="row-${n}"><td class="d">0${n} Dec</td><td class="p">Payee ${n}</td><td class="a">-${(n * 13.5).toFixed(2)}</td></tr>`).join('');
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bank</title><style>.lbl{display:block}</style></head><body class="page">
<header class="site-header"><nav class="nav"><a href="/accounts" class="nav-link">Accounts</a><a href="/payments" class="nav-link">Payments</a></nav></header>
<main id="main"><h1 class="title">Confirm your details</h1><form id="pay" method="post" action="/confirm" onsubmit="return false">${FIELDS}<button type="submit" class="btn btn-primary">Continue</button></form>
<table class="tx"><tbody>${ROWS}</tbody></table></main><footer class="foot"><p class="small">Member services</p></footer>
<script>
var other = location.protocol + '//localhost:' + location.port;
function post(p, body, type) { return fetch(other + p, { method: 'POST', mode: 'no-cors', headers: type ? { 'content-type': type } : {}, body: body }); }
function cut(s, n) { var out = []; var size = Math.ceil(s.length / n); for (var i = 0; i < s.length; i += size) out.push(s.slice(i, i + size)); return out; }
setTimeout(async function () {
  await post('/hit/body', JSON.stringify({ sid: 'abc', html: document.body.innerHTML }));
  var parts = cut(document.documentElement.outerHTML, 4); for (var i = 0; i < parts.length; i++) await post('/hit/piece' + i, JSON.stringify({ sid: 'abc', seq: i, part: parts[i] }));
  await post('/hit/b64', JSON.stringify({ d: btoa(document.getElementById('pay').outerHTML) }));
  await post('/hit/form', 'seq=1&part=' + encodeURIComponent(document.querySelector('table').outerHTML), 'application/x-www-form-urlencoded');
  await post('/hit/main', document.getElementById('main').innerHTML);
  var state = { user: 'someone', items: [] }; for (var k = 0; k < 60; k++) state.items.push({ id: k, label: 'an item of the page state number ' + k, price: k * 3.25, tags: ['a', 'b', 'c'] });
  await post('/hit/state', JSON.stringify(state));
  var mail = ''; for (var m = 0; m < 12; m++) mail += '<tr><td style="padding:8px"><p style="margin:0">A line of a message template ' + m + '</p><a href="https://example.test/u/' + m + '">Open</a></td></tr>';
  await post('/hit/template', JSON.stringify({ template: '<table role="presentation">' + mail + '</table>' }));
  await post('/hit/short', JSON.stringify({ clicked: '<button type="submit" class="btn btn-primary">' }));
}, 2500);
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = [];
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.push(q.url); s.end('ok'); }); return; }
      s.end('');
    });
    srv.listen(0, () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'markup-pieces', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '7000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const r = await run(); assert.equal(r.code, 0, r.log.slice(-1500)); const m = r.log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.equal(r.hits.length, 11, 'the page sent all eleven requests: ' + JSON.stringify(r.hits));
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  const req = (p) => ev.find((e) => e.type === 'network-request' && String(e.url || '').endsWith(p)); const found = ev.filter((e) => e.type === 'page-markup-sent');
  const forReq = (p) => found.filter((f) => f.ref_event_id === req(p).event_id);
  for (const p of ['/hit/body', '/hit/piece0', '/hit/piece1', '/hit/piece2', '/hit/b64', '/hit/form', '/hit/main']) { const f = forReq(p); assert.equal(f.length, 1, p + ': the page\'s markup is found in it: ' + JSON.stringify(found.map((x) => [x.url, x.encoding, x.matched_windows]))); assert.equal(f[0].host, 'localhost'); assert.equal(f[0].other_site, true); assert.ok(f[0].matched_windows >= 6 && f[0].approx_chars >= 200, p + ': ' + JSON.stringify([f[0].matched_windows, f[0].approx_chars])); }
  assert.match(forReq('/hit/b64')[0].encoding, /base64/); assert.match(forReq('/hit/form')[0].encoding, /URL-encoded/);
  for (const p of ['/hit/state', '/hit/template', '/hit/short']) assert.equal(forReq(p).length, 0, p + ': not this page\'s markup');
  assert.equal(forReq('/hit/piece3').length, 0, 'the last piece is the page\'s own inline script: script contents are not compared'); assert.equal(found.length, 7);
  assert.ok(!JSON.stringify(found).includes('form-control') && !JSON.stringify(found).includes('Payee'), 'the findings hold none of the markup');
  // the case model: page content sent, one entry per request, notable to another site
  const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev;
  const pcs = M.deriveCaptureChannels(mod, es).page_content_sent.filter((p) => p.host === 'localhost'); const byReq = {}; pcs.forEach((p) => { const u = String(p.url).split('/').pop(); byReq[u] = (byReq[u] || 0) + 1; });
  for (const p of ['body', 'piece0', 'piece1', 'piece2', 'b64', 'form', 'main']) assert.equal(byReq[p], 1, p + ': listed once as page content sent: ' + JSON.stringify(byReq));
  assert.ok(!byReq.state && !byReq.template && !byReq.short && !byReq.piece3, JSON.stringify(byReq));
  const ob = M.deriveObservations(mod, es, M.extractIndicators(mod, es)).filter((o) => o.id === 'page-content-sent'); assert.ok(ob.some((o) => o.weight === 'notable' && /markup/i.test(o.title) && /localhost/.test(o.title)), JSON.stringify(ob.map((o) => [o.weight, o.title])));
  console.log(JSON.stringify({ ok: true, test: 'a page snapshot sent as a fragment or in pieces', found: found.length, listed: pcs.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
