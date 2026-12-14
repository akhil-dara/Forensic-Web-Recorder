'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A code typed one character per box. Six <input maxlength=1> boxes, as bank and
// phishing one-time-code pages use: each input event held one character, the case model drops typed values under four characters and
// the live matcher works per field, so a page that joined the six digits and sent them gave no finding. The page here moves focus box
// to box as a code is typed, then sends the code: joined in JSON under "otp", one value per box under the boxes' names, inside base64
// of a JSON record, and bare in a query; and two requests that hold the same digits without being the code (inside a longer number,
// inside a timestamp), which must give nothing.
// Expected: one field-group event (no values); the boxes' input events and key names withheld; typed-secret-sent for the four real
// sends, each saying how the code was written; nothing for the two others; the code in no event but the requests the page sent, and no
// hash of it anywhere. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const crypto = require('crypto');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const CODE = '482913'; // made up

const PAGE = `<!doctype html><html><body><h1>Enter the code we sent you</h1>
<form id="f" onsubmit="return false"><div class="row">${[1, 2, 3, 4, 5, 6].map((n) => `<input type="tel" inputmode="numeric" maxlength="1" name="d${n}" style="width:40px;height:44px;font-size:24px;text-align:center">`).join('')}</div>
<input name="note" aria-label="Note" style="width:200px"></form>
<div class="grid" style="margin-top:300px">${[0, 1, 2].map(() => `<div>${[0, 1, 2, 3, 4].map(() => '<input maxlength="1" style="width:30px;height:30px">').join('')}</div>`).join('')}</div>
<script>
var boxes = [].slice.call(document.querySelectorAll('.row input')); var sent = false;
setTimeout(function () { var cell = document.querySelector('.grid input'); cell.value = 'x'; cell.dispatchEvent(new Event('input', { bubbles: true })); }, 400); /* a grid of one-character cells (a crossword): not a code */
boxes.forEach(function (b, i) { b.addEventListener('input', function () { b.setAttribute('value', b.value); /* as frameworks keep the attribute in step */ if (b.value && boxes[i + 1]) boxes[i + 1].focus(); var code = boxes.map(function (x) { return x.value; }).join(''); if (code.length === 6 && !sent) { sent = true; go(code); } }); });
async function go(code) {
  await fetch('/hit/json', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'someone', otp: code }) });
  await fetch('/hit/boxes', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: boxes.map(function (x) { return x.name + '=' + x.value; }).join('&') });
  await fetch('/hit/b64', { method: 'POST', body: 'd=' + btoa(JSON.stringify({ code: code, u: 'someone@example.test' })) });
  await fetch('/hit/bare?c=' + code + '&t=1');
  await fetch('/hit/lat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lat: Number('51.' + code), zoom: 12 }) });
  await fetch('/hit/stamp?ts=2026-12-07T10:00:00.' + code + 'Z');
}
</script></body></html>`;

// The same row as component libraries draw it (Chakra, MUI, Ant Design, seen on their sites): no maxlength, no names, each box
// in an element of its own, one character kept per box by the page script
const PAGE2 = `<!doctype html><html><body><h1>Verification</h1>
<div class="otp">${[1, 2, 3, 4, 5, 6].map((n) => `<span class="cell"><input aria-label="Character ${n} of 6" type="text" size="1" style="width:36px;height:40px;text-align:center"></span>`).join('')}</div>
<script>
var boxes = [].slice.call(document.querySelectorAll('.otp input')); var sent = false;
boxes.forEach(function (b, i) { b.addEventListener('input', function () { if (b.value.length > 1) b.value = b.value.slice(-1); if (b.value && boxes[i + 1]) boxes[i + 1].focus(); var code = boxes.map(function (x) { return x.value; }).join(''); if (code.length === 6 && !sent) { sent = true; fetch('/hit/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ verificationCode: code }) }); } }); });
</script></body></html>`;

function run(PAGE, id) {
  return new Promise((resolve, reject) => {
    const hits = new Map();
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url.split('?')[0], q.url + ' ' + Buffer.concat(b).toString()); s.end('ok'); }); return; }
      s.end('');
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: id, url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '4000', FWR_LURE_TYPE: CODE, FWR_LURE_TYPE_FIELD: 'tel,text', FWR_LURE_TYPE_BOXES: '1', FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}
function filesUnder(dir) { const out = []; for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (fs.statSync(p).isDirectory()) out.push(...filesUnder(p)); else out.push(p); } return out; }

(async () => {
  const { code, log, hits } = await run(PAGE, 'code-boxes');
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.deepEqual([...hits.keys()].sort(), ['/hit/b64', '/hit/bare', '/hit/boxes', '/hit/json', '/hit/lat', '/hit/stamp'], 'the page sent the six requests: ' + log.slice(-600));
  assert.ok(hits.get('/hit/json').includes('"otp":"' + CODE + '"'), 'with the code the runner typed');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const groups = ev.filter((e) => e.type === 'field-group'); assert.equal(groups.length, 1, 'one group is announced'); assert.equal(groups[0].boxes, 6); assert.deepEqual(groups[0].members.map((x) => x.name), ['d1', 'd2', 'd3', 'd4', 'd5', 'd6']);
  const cell = ev.find((e) => e.type === 'input' && e.field && e.field.value === 'x'); assert.ok(cell && !cell.code_box && cell.field.sensitive === false, 'a cell of a grid of one-character boxes is an ordinary field: ' + JSON.stringify(cell && cell.field));
  const inputs = ev.filter((e) => e.type === 'input' && e.code_box); assert.equal(inputs.length, 6, 'six box inputs: ' + inputs.length);
  assert.ok(inputs.every((e) => e.field.sensitive === true && e.field.value === undefined && e.field.value_hash === undefined && e.code_box.size === 6), 'the boxes are sensitive: no value, no hash');
  assert.deepEqual(inputs.map((e) => e.code_box.index), [0, 1, 2, 3, 4, 5], 'in box order');
  const keys = ev.filter((e) => e.type === 'keydown' && e.code_box); assert.ok(keys.length >= 6 && keys.every((e) => e.key === '[REDACTED]' && e.code === '[REDACTED]'), 'key names in the boxes are withheld: ' + JSON.stringify(keys.map((e) => e.key)));
  const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^\w+:\/\/[^/]+/, '').split('?')[0];
  const sent = ev.filter((e) => e.type === 'typed-secret-sent').map((e) => ({ at: rel((byId.get(e.ref_event_id) || {}).url), enc: e.encoding, boxes: e.code_boxes, by_input: e.boxes_entered_by_input, whole: e.whole_value, note: e.note }));
  const at = (u) => sent.find((f) => f.at === u);
  assert.ok(at('/hit/json') && /as the value of "otp"/.test(at('/hit/json').enc), 'joined under otp: ' + JSON.stringify(sent.map((f) => [f.at, f.enc])));
  assert.ok(at('/hit/boxes') && /one value per box/.test(at('/hit/boxes').enc), 'one value per box');
  assert.ok(at('/hit/b64') && /as the value of "code", inside base64/.test(at('/hit/b64').enc), 'inside base64: ' + JSON.stringify(at('/hit/b64')));
  assert.ok(at('/hit/bare') && /the boxes joined, as written/.test(at('/hit/bare').enc), 'bare in a query');
  assert.ok(!at('/hit/lat') && !at('/hit/stamp'), 'the same digits inside a longer number or a timestamp are not the code: ' + JSON.stringify(sent.map((f) => f.at)));
  assert.ok(sent.every((f) => f.boxes === 6 && f.by_input === 6 && f.whole && /Each box got its character by an input event/.test(f.note)), 'each finding says the boxes were filled by input events');
  // the code is in no event but the requests the page sent (and what was decoded from them); no finding holds it; no hash of it
  const holding = ev.filter((e) => JSON.stringify(e).includes(CODE)).filter((e) => !(e.type === 'artifact-created' && String(e.source_url || '').includes(CODE) && !JSON.stringify({ ...e, source_url: '' }).includes(CODE))).map((e) => e.type); /* a saved response body names the address of the page's own request */ assert.ok(holding.every((t) => /^network-|^websocket-/.test(t)), 'only what the page sent holds the code: ' + JSON.stringify([...new Set(holding)]));
  const sha = crypto.createHash('sha256').update(CODE).digest('hex').slice(0, 12); for (const f of filesUnder(dir)) { let b = fs.readFileSync(f); if (b[0] === 0x1f && b[1] === 0x8b) { try { b = zlib.gunzipSync(b); } catch (_) { /* not gzip */ } } assert.ok(!b.toString('latin1').toLowerCase().includes(sha), 'no hash of the code in ' + path.relative(dir, f)); }
  const snaps = ev.filter((e) => e.type === 'dom-snapshot'); assert.ok(snaps.length >= 1); assert.ok(snaps.some((e) => e.sensitive_values_withheld >= 6), 'the snapshot taken after typing emptied the six boxes: ' + JSON.stringify(snaps.map((e) => [e.reason, e.sensitive_values_withheld])));
  for (const sn of snaps) { const f = filesUnder(dir).find((x) => path.basename(x).startsWith(sn.sha256)); const html = fs.readFileSync(f, 'utf8'); for (let n = 1; n <= 6; n++) { const tag = (html.match(new RegExp('<input[^>]*name="d' + n + '"[^>]*>')) || [''])[0]; assert.ok(tag && !new RegExp('value="' + CODE[n - 1] + '"').test(tag), 'box ' + n + ' holds no digit in snapshot ' + sn.reason + ': ' + tag); } }
  // the case model: one credential-like input for the row (not six), and the code finding worded as a code sent to the page's own site
  const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const ind = M.extractIndicators(mod, mod.events || ev); const obs = M.deriveObservations(mod, mod.events || ev, ind);
  const cs = obs.filter((o) => o.id === 'code-boxes-sent'); assert.equal(cs.length, 1, JSON.stringify(obs.map((o) => o.id))); assert.equal(cs[0].weight, 'info'); assert.ok(cs[0].title.indexOf('A code entered in 6 boxes was sent to 127.0.0.1, the page' + String.fromCharCode(39) + 's own site') === 0 && cs[0].detail.indexOf('4 request(s) carried the whole code') >= 0 && /Each box got its character by an input event/.test(cs[0].detail), cs[0].title + ' | ' + cs[0].detail);
  assert.ok(!obs.some((o) => /^typed-secret-sent/.test(o.id)), 'not also worded as text typed into a field');
  const cred = obs.filter((o) => o.id === 'credential-input'); assert.ok(cred.length === 1 && /A code in 6 one-character boxes/.test(cred[0].detail) && !/times/.test(cred[0].title), 'one credential-like input for the row: ' + JSON.stringify(cred.map((o) => [o.title, o.detail.slice(0, 120)])));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  // boxes without maxlength or names
  const r2 = await run(PAGE2, 'code-boxes-plain'); assert.equal(r2.code, 0, r2.log.slice(-1500)); const m2 = r2.log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m2); assert.ok((r2.hits.get('/hit/verify') || '').includes(CODE), 'the second page sent the code: ' + r2.log.slice(-400));
  const ev2 = zlib.gunzipSync(fs.readFileSync(path.join(root, 'test-artifacts', 'live-cases', m2[1], 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  assert.equal(ev2.filter((e) => e.type === 'field-group' && e.boxes === 6).length, 1, 'the row is recognised without maxlength');
  const in2 = ev2.filter((e) => e.type === 'input' && e.code_box); assert.ok(in2.length >= 6 && in2.every((e) => e.field.value === undefined && e.field.sensitive === true), 'its boxes are sensitive');
  const s2 = ev2.filter((e) => e.type === 'typed-secret-sent'); assert.ok(s2.length === 1 && /as the value of "verificationCode"/.test(s2[0].encoding) && s2[0].code_boxes === 6, JSON.stringify(s2.map((e) => e.encoding)));
  assert.ok(ev2.filter((e) => JSON.stringify(e).includes(CODE)).every((e) => /^network-/.test(e.type)), 'only the request holds the code');
  console.log(JSON.stringify({ ok: true, test: 'a code typed one character per box, then sent', findings: sent.length, box_inputs: inputs.length, plain_boxes: in2.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
