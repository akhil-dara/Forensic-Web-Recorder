'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// The text a page shows, sent as separate runs. A script can send what a page shows as a list (each list item's text as a
// string of a JSON array, as api.panxo.ai got the headlines of independent.co.uk) or as Markdown with the page's links between the
// runs (as a chat service got the text of newrelic.com): no 160 characters of the page's text follow one another, so the page-text
// rule found nothing. The page here shows 40 account lines and, four seconds after loading,
//  1. sends 30 of them as a JSON array to another site (127.0.0.2, while the page is 127.0.0.1): /runs,
//  2. sends the other 10 as Markdown links, line breaks written as \n in a JSON string: /markdown,
//  3. sends 4 of them (/few) and its title (/title) to the other site, and 8 of them to its own site (/save).
// Expected: page-text-sent with in_pieces for /runs (30 runs), /markdown (10) and /save (8, its own site); nothing for /few and
// /title; no finding holds the text; the case model says the text went in separate runs, notable for the other site. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..'); const NL = String.fromCharCode(10); const hits = new Map();
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const WHO = ['Grocery store', 'Landlord for the flat', 'J. Doe', 'Water company', 'Book shop', 'Rail tickets', 'Pharmacy']; const lines = [];
for (let i = 0; i < 40; i++) lines.push('Payment ' + (i + 1) + ' to ' + WHO[i % WHO.length] + ' on ' + (1 + i % 27) + ' March, ' + (40 + i * 7) + '.' + (10 + i) + ' EUR, booked');
const sink = http.createServer((q, s) => { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { hits.set(q.url, Buffer.concat(b)); s.setHeader('access-control-allow-origin', '*'); s.end('ok'); }); });
sink.listen(0, '127.0.0.2', () => {
  const X = 'http://127.0.0.2:' + sink.address().port;
  const PAGE = ['<!doctype html><html><head><title>Online banking: your account and its payments this month</title></head><body><h1>Online banking</h1><ul>' + lines.map((l, i) => '<li><a href="/payment/' + i + '"><span>' + l + '</span></a></li>').join('') + '</ul>',
    '<script>',
    'setTimeout(function () { var rows = Array.from(document.querySelectorAll("li span")).map(function (e) { return e.textContent; });',
    "  fetch('" + X + "/runs', { method: 'POST', mode: 'no-cors', body: JSON.stringify({ uid: 'u-1', t: 'bank', rows: rows.slice(0, 30) }) });",
    "  fetch('" + X + "/markdown', { method: 'POST', mode: 'no-cors', body: JSON.stringify({ session: 's-1', pagetextwithlinks: rows.slice(30).map(function (r, i) { return '[' + r + '](' + location.origin + '/payment/' + (30 + i) + ')'; }).join(String.fromCharCode(10, 10) + '        ') }) });",
    "  fetch('" + X + "/few', { method: 'POST', mode: 'no-cors', body: JSON.stringify({ rows: rows.slice(0, 4) }) });",
    "  fetch('" + X + "/title', { method: 'POST', mode: 'no-cors', body: JSON.stringify({ t: document.title }) });",
    "  fetch('/save', { method: 'POST', body: JSON.stringify({ rows: rows.slice(10, 18) }) });",
    '}, 4000);',
    '</script></body></html>'].join(NL);
  const srv = http.createServer((q, s) => { if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); } const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { if (q.method === 'POST') hits.set(q.url, Buffer.concat(b)); s.end('ok'); }); });
  srv.listen(0, '127.0.0.1', () => {
    const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'page-runs-test', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '8000' };
    const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
    child.on('exit', (code) => {
      srv.close(); sink.close();
      (async () => { try {
        assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
        assert.deepEqual([...hits.keys()].sort(), ['/few', '/markdown', '/runs', '/save', '/title'], 'the servers got the five requests');
        const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
        const jl = text.split(NL).filter(Boolean); const ev = jl.map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e])); const rel = (u) => String(u || '').replace(/^[a-z]+:[/][/][^/]+/i, '');
        const found = ev.filter((e) => e.type === 'page-text-sent').map((e) => ({ path: rel((byId.get(e.ref_event_id) || {}).url), other: e.other_site, enc: e.encoding, pieces: e.matched_pieces, in_pieces: e.in_pieces, chars: e.approx_chars, windows: e.matched_windows }));
        const at = (p) => found.find((f) => f.path === p); const show = JSON.stringify(found);
        assert.ok(at('/runs') && at('/runs').in_pieces === true && at('/runs').pieces === 30 && at('/runs').other === true && at('/runs').windows === undefined && at('/runs').chars === lines.slice(0, 30).join('').length, 'thirty runs as a JSON array to the other site: ' + show);
        assert.ok(at('/markdown') && at('/markdown').in_pieces === true && at('/markdown').pieces === 10 && at('/markdown').other === true, 'ten runs as Markdown with links: ' + show);
        assert.ok(at('/save') && at('/save').in_pieces === true && at('/save').pieces === 8 && at('/save').other === false, 'eight runs to its own site: ' + show);
        assert.ok(!at('/few') && !at('/title'), 'four runs and the title are not reported: ' + show);
        for (const l of jl.filter((x) => x.includes('"page-text-sent"'))) assert.ok(!/Payment \d+ to|Grocery|Landlord/.test(l), 'no finding holds the page text');
        const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev; const obs = M.deriveObservations(mod, es, M.extractIndicators(mod, es)).filter((o) => o.id === 'page-text-sent');
        assert.ok(obs.some((o) => o.weight === 'notable' && /127[.]0[.]0[.]2, a different site, in separate runs$/.test(o.title) && /up to 30 separate runs of the page’s visible text/.test(o.detail)), 'notable for the other site, said to be in separate runs: ' + JSON.stringify(obs.map((o) => [o.weight, o.title, o.detail.slice(0, 120)])));
        assert.ok(obs.some((o) => o.weight === 'info' && /in separate runs$/.test(o.title) && !/different site/.test(o.title)), 'its own site is info');
        const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 400));
        console.log(JSON.stringify({ ok: true, test: 'page text sent as separate runs, matched against DOM snapshots', findings: found }));
      } catch (e) { console.error(e && e.stack || e); process.exitCode = 1; } })();
    });
  });
});
