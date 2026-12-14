'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed values sent in encodings the matcher did not read.
// 1. Percent-encoding other than one encodeURIComponent pass. A native form POST and URLSearchParams escape ! ' ( ) ~, which
//    encodeURIComponent leaves bare; a form serialized and then encoded again turns % into %25; escape() differs again. A password
//    holding those characters was not found in such a request. The page here types into a password field and sends the value
//    (a) by submitting a real form (method=post) into a hidden frame, (b) as a URLSearchParams body, (c) as a form serialized with
//    URLSearchParams and then encoded again in an address (a skimmer beacon), (d) escape()d in an address, (e) the control: one
//    encodeURIComponent pass.
// 2. Card numbers whose spaces differ between the field and what is sent. A checkout field that adds a space every four digits holds
//    "4539 1488 0343 6467"; a skimmer sends (a) the digits alone, (b) the four groups as a JSON array, (c) the groups joined with
//    dashes, (d) the control: the field's value as it is.
// Expected: typed-secret-sent, whole value, for every request; no event holds either value except the requests that carried them.
// Loopback only; the card number is made up.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const PW = "Q!w(9)~zz-2026x'k"; // made up
const CARD = '4539148803436467'; // made up

const PW_PAGE = `<!doctype html><html><body>
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<iframe name="sink" style="width:1px;height:1px"></iframe>
<form id="f" method="post" action="/hit/form" target="sink"><input type="hidden" name="user" value="someone"><input type="hidden" name="pw" id="hp"></form>
<script>
var want = ${PW.length};
var t = setInterval(async function () { var v = document.getElementById('p').value; if (v.length < want) return; clearInterval(t);
  document.getElementById('hp').value = v; document.getElementById('f').submit();
  await new Promise(function (r) { setTimeout(r, 400); });
  await fetch('/hit/usp', { method: 'POST', body: new URLSearchParams({ p: v }) });
  new Image().src = '/hit/dbl?d=' + encodeURIComponent(new URLSearchParams({ u: 'someone', p: v }).toString());
  await fetch('/hit/esc?d=' + escape(v));
  await fetch('/hit/plain?p=' + encodeURIComponent(v));
}, 200);
</script></body></html>`;

const CARD_PAGE = `<!doctype html><html><body>
<input id="c" type="tel" name="cardnumber" autocomplete="cc-number" aria-label="Card number" style="width:300px">
<script>
var c = document.getElementById('c');
c.addEventListener('input', function () { var d = c.value.replace(/[^0-9]/g, '').slice(0, 16); var g = d.match(/.{1,4}/g) || []; var nv = g.join(' '); if (nv !== c.value) c.value = nv; });
var t = setInterval(async function () { if (c.value.length < 19) return; clearInterval(t); var v = c.value; var d = v.replace(/ /g, ''); var g = d.match(/.{1,4}/g);
  await fetch('/hit/digits', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cc: d }) });
  await fetch('/hit/groups', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ c: g }) });
  new Image().src = '/hit/dashed?cc=' + g.join('-');
  await fetch('/hit/same', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cc: v }) });
}, 200);
</script></body></html>`;

function run(page, id, value, field) {
  return new Promise((resolve, reject) => {
    const hits = new Map();
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(page); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url.split('?')[0], Buffer.concat(b)); s.end('ok'); }); return; }
      s.end('');
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id, url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '5000', FWR_LURE_TYPE: value, FWR_LURE_TYPE_FIELD: field, FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}
function findings(log) {
  const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  return { dir, ev, sent: ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), enc: e.encoding, whole: e.whole_value })) };
}

(async () => {
  const a = await run(PW_PAGE, 'encoded-password', PW, 'password'); assert.equal(a.code, 0, a.log.slice(-1500));
  assert.deepEqual([...a.hits.keys()].sort(), ['/hit/dbl', '/hit/esc', '/hit/form', '/hit/plain', '/hit/usp'], 'the server got the five requests');
  const fa = findings(a.log); const wholeAt = (list, u) => list.some((f) => f.at === u && f.whole);
  for (const u of ['/hit/form', '/hit/usp', '/hit/dbl', '/hit/esc', '/hit/plain']) assert.ok(wholeAt(fa.sent, u), u + ': the whole password is found: ' + JSON.stringify(fa.sent));
  assert.ok(fa.sent.some((f) => f.at === '/hit/dbl' && /URL-encoding.*URL-encoding|inside URL-encoding, inside URL-encoding/.test(f.enc)), 'the double encoding is named: ' + JSON.stringify(fa.sent.filter((f) => f.at === '/hit/dbl')));
  const b = await run(CARD_PAGE, 'encoded-card', CARD, 'tel'); assert.equal(b.code, 0, b.log.slice(-1500));
  assert.deepEqual([...b.hits.keys()].sort(), ['/hit/dashed', '/hit/digits', '/hit/groups', '/hit/same'], 'the server got the four requests');
  const fb = findings(b.log);
  for (const u of ['/hit/digits', '/hit/groups', '/hit/dashed', '/hit/same']) assert.ok(wholeAt(fb.sent, u), u + ': the whole card number is found: ' + JSON.stringify(fb.sent));
  assert.ok(!fb.sent.some((f) => /XOR/.test(f.enc)), 'no separator change is called XOR: ' + JSON.stringify(fb.sent));
  for (const f of [fa, fb]) { const v = await verifyCase(f.dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600)); }
  console.log(JSON.stringify({ ok: true, test: 'typed values in other percent-encodings and with other separators', password: fa.sent.length, card: fb.sent.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
