'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Search boxes that were treated as password fields. The sensitive-field rule matched "key" inside "keyword" and
// "private" inside "privately", and counted autocomplete="new-password", which pages put on search and address boxes to keep the
// browser from offering saved values. On homedepot.com, wayfair.com, macys.com, sephora.com, nordstrom.com, walgreens.com,
// aliexpress.com, magicbricks.com, startpage.com and zillow.com the search box was a "sensitive field": what was typed was withheld
// from the journal (so the case model could not say where it went), its keys were withheld, and the site's own suggestions request
// was reported as a typed secret sent.
// A. <input type="search" name="keyword" placeholder="Search by keyword or item number">. B. zillow.com's box: type text, role
// combobox, autocomplete="new-password", enterkeyhint="search". Each page asks its own site for suggestions at every input and sends
// the finished query to another site (127.0.0.2, while the page is 127.0.0.1).
// Expected for A and B: input events with the value, not sensitive; the keys as typed; no typed-secret finding; the case model's
// data flow from the typed text to the other site; no credential observation.
// C. <input type="text" name="api_key">: still sensitive: no value in the journal, keys withheld, typed-secret-sent to the other site.
// Loopback only; the typed values are made up.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..'); const NL = String.fromCharCode(10); const TEXT = 'Fwr test query 7Q2';
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const FIELDS = {
  A: '<input id="f" type="search" name="keyword" placeholder="Search by keyword or item number" role="combobox" style="width:320px">',
  B: '<input id="f" type="text" role="combobox" aria-autocomplete="list" autocomplete="new-password" aria-label="Search" enterkeyhint="search" placeholder="Enter an address, neighborhood, city, or ZIP code" style="width:320px">',
  C: '<input id="f" type="text" name="api_key" aria-label="API key" style="width:320px">',
  D: '<input id="f" type="text" name="vendor-search-handler" placeholder="Search…" aria-label="Cookie list search" style="width:320px">' }; // D: the search box of a consent dialog, on 35 sites of the saved cases
function run(id, kinds) { return new Promise((resolve, reject) => { const hits = [];
  const sink = http.createServer((q, s) => { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.push(q.url + ' ' + Buffer.concat(b).toString()); s.setHeader('access-control-allow-origin', '*'); s.end('ok'); }); });
  sink.listen(0, '127.0.0.2', () => { const X = 'http://127.0.0.2:' + sink.address().port;
    const PAGE = '<!doctype html><html><head><title>Shop</title></head><body><h1>Shop</h1>' + FIELDS[id] + NL + '<script>' + NL + 'var f = document.getElementById("f"); var done = false; f.addEventListener("input", function () { fetch("/suggest?q=" + encodeURIComponent(f.value)); if (f.value.length >= ' + TEXT.length + " && !done) { done = true; fetch('" + X + "/collect', { method: 'POST', mode: 'no-cors', body: JSON.stringify({ term: f.value }) }); } });" + NL + '</script></body></html>';
    const srv = http.createServer((q, s) => { if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); } s.setHeader('content-type', 'application/json'); s.end('[]'); });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'search-box-' + id, url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '3500', FWR_LURE_TYPE: TEXT, FWR_LURE_TYPE_FIELD: kinds, FWR_LURE_TYPE_KEYS: 'real' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; }); child.on('error', reject);
      child.on('exit', (code) => { srv.close(); sink.close(); try { assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written'); const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]);
        const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString(); const ev = text.split(NL).filter(Boolean).map(JSON.parse); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); });
        assert.ok(hits.some((h) => h.indexOf('/collect') === 0 && h.includes(TEXT)), id + ': the page sent the finished text to the other site: ' + log.slice(-400));
        const M = require('../lib/case-model'); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev;
        resolve({ id, dir, ev, text, inputs: ev.filter((e) => e.type === 'input' && e.field), keys: ev.filter((e) => e.type === 'keydown' && e.is_trusted !== false), secrets: ev.filter((e) => /^typed-secret/.test(e.type)), flows: M.deriveDataFlows(mod, es).flows.filter((r) => r.source.kind === 'typed'), obs: M.deriveObservations(mod, es, M.extractIndicators(mod, es)) }); } catch (e) { reject(e); } }); }); }); }); }

(async () => {
  for (const [id, kinds] of [['A', 'search'], ['B', 'text'], ['D', 'text']]) { const r = await run(id, kinds);
    assert.ok(r.inputs.length >= TEXT.length && r.inputs.every((e) => e.field.sensitive === false), id + ': the search box is an ordinary field: ' + JSON.stringify(r.inputs.slice(-1).map((e) => e.field)));
    assert.equal(r.inputs[r.inputs.length - 1].field.value, TEXT, id + ': what was typed is in the journal'); assert.ok(r.inputs.every((e) => e.field.sensitive_by === undefined), id + ': and no reason for being sensitive is given'); assert.ok(r.keys.filter((e) => e.key && e.key.length === 1).length >= TEXT.length - 2 && !r.keys.some((e) => e.key === '[REDACTED]'), id + ': the keys are journaled as typed: ' + JSON.stringify(r.keys.slice(0, 4).map((e) => e.key)));
    assert.equal(r.secrets.length, 0, id + ': nothing is reported as a typed secret: ' + JSON.stringify(r.secrets.map((e) => [e.type, e.host])));
    assert.ok(r.flows.some((f) => f.source.value === TEXT && f.host === '127.0.0.2' && /body/.test(f.where)), id + ': the case model says where the typed text went: ' + JSON.stringify(r.flows.map((f) => [f.source.value.length, f.host, f.where]).slice(0, 6)));
    assert.ok(!r.obs.some((o) => /credential|typed-secret/.test(o.id)), id + ': no credential observation: ' + JSON.stringify(r.obs.filter((o) => /credential|typed-secret/.test(o.id)).map((o) => o.title)));
    assert.equal((await verifyCase(r.dir)).valid, true, id + ': the case verifies'); }
  const c = await run('C', 'text');
  assert.ok(c.inputs.length >= TEXT.length && c.inputs.every((e) => e.field.sensitive === true && e.field.value === undefined), 'C: a field named api_key is still sensitive'); assert.ok(!c.text.includes(TEXT.slice(0, 12)) || c.ev.filter((e) => JSON.stringify(e).includes(TEXT.slice(0, 12))).every((e) => e.type === 'network-request'), 'C: the value is only in what the page itself sent');
  assert.ok(c.inputs.every((e) => e.field.sensitive_by === 'name: key'), 'C: the journal says why the field is sensitive: ' + JSON.stringify(c.inputs.slice(-1).map((e) => e.field))); const co = c.obs.find((o) => o.id === 'credential-input'); assert.ok(co && /the recorder treats the field as sensitive by its name: key/.test(co.detail), 'C: and so does the observation: ' + (co && co.detail));
  assert.ok(c.secrets.some((e) => e.type === 'typed-secret-sent' && e.host === '127.0.0.2'), 'C: and reported as a typed secret sent: ' + JSON.stringify(c.secrets.map((e) => [e.type, e.host])));
  assert.equal((await verifyCase(c.dir)).valid, true, 'C: the case verifies');
  console.log(JSON.stringify({ ok: true, test: 'search boxes named keyword or marked new-password are ordinary fields; an API key field is not', secrets_reported_for_the_key_field: c.secrets.length }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
