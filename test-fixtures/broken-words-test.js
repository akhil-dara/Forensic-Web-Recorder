'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Words broken up in a page's markup are told. Seen on 9 Dec 2026: a kit page carried a text about food in which every
// longer word was split by an empty <a> of one random class (47 of them), and the page did not display it; an earlier lure put
// short pieces of hidden text inside the words of its instructions. A reader sees whole words; a program that looks for words in
// the source does not. In 369 saved cases of real sites only those two sites did either.
// Page (loopback, made up): a line of ordinary words, each longer word split by an empty <a class="Qx7TestClass">, in a block the
// page does not display; nothing else.
// Expected: one words-broken-in-markup event from the DOM snapshot (kind, count, element, class, the text as written and with the
// elements taken out); the finding "The page on 127.0.0.1 breaks up words in its markup with N empty elements"; the case verifies.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const CLS = 'Qx7TestClass'; const WORDS = 'Garden tools and seeds Information Choose from a range of spades rakes watering cans gloves and planters Tulips Daffodils Crocuses Lavender Rosemary'.split(' ');
const brk = (w) => w.replace(/^([A-Za-z]{3})([A-Za-z])/, '$1<a class="' + CLS + '"></a>$2'); const N = WORDS.filter((w) => /^[A-Za-z]{4}/.test(w)).length;
const PAGE = '<!doctype html><html><head><title>Please wait</title><style>.profile{display:none}</style></head><body><p>Please wait.</p><div class="profile"><h1>' + WORDS.slice(0, 5).map(brk).join(' ') + '</h1><p>' + WORDS.slice(5).map(brk).join(' ') + '</p></div></body></html>';
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html; charset=utf-8'); s.end(PAGE); });
srv.listen(0, () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'broken-words', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_DOWNLOADS: 'block', FWR_LURE_LOAD_MS: '4000' }; delete env.FWR_LURE_STEPS; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      const bw = ev.filter((e) => e.type === 'words-broken-in-markup'); assert.equal(bw.length, 1, 'told once for the page, however many snapshots: ' + JSON.stringify(ev.filter((e) => e.type === 'dom-snapshot').map((e) => e.reason)));
      assert.ok(bw[0].kind === 'empty elements' && bw[0].count === N && bw[0].element === 'a' && bw[0].class_name === CLS && /^Garden tools and seeds Information Choose from a range of spades/.test(bw[0].reads_as) && /^Gar den too ls and see ds Inf ormation/.test(bw[0].in_markup) && bw[0].snapshot_artifact_id, JSON.stringify(bw[0]));
      const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev; const obs = M.deriveObservations(mod, es, M.extractIndicators(mod, es));
      const f = obs.find((o) => o.id === 'words-broken-in-markup'); assert.ok(f && f.weight === 'notable' && f.title === 'The page on 127.0.0.1 breaks up words in its markup with ' + N + ' empty elements', JSON.stringify(obs.map((o) => [o.id, o.title])));
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'words broken up in a page’s markup, told from the DOM snapshot', count: N }));
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
