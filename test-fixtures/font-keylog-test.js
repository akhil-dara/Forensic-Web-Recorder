'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A font key logger: a stylesheet from another origin declares one @font-face per character, its unicode-range set to that
// character, all in the family the field uses. The browser fetches a face the first time its character is drawn in the field; no
// script runs and the page does nothing. Recorded twice: the character as a bare query (url(/f?a), escaped as /f?%40 for "@") and as
// the last part of the path (url(/f/a.woff)). Each case reports every key typed into the field, one per request, counting the
// characters typed again (no new face is fetched for them), and names the stylesheet Chromium reports as the requester. The cases
// verify. Loopback only (127.0.0.1 and 127.0.0.2).
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const NL = String.fromCharCode(10); const TYPED = 'Fwr.Test.q7k2@example.invalid';
const CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.@-_';
const distinct = new Set(TYPED).size; const repeats = TYPED.length - distinct;
const root = path.join(__dirname, '..'); const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
function record(form) {
  return new Promise((resolve, reject) => {
    const hits = [];
    const sink = http.createServer((q, s) => {
      if (q.url.startsWith('/fl.css')) { s.setHeader('content-type', 'text/css'); return s.end(CHARS.split('').map((c) => '@font-face { font-family: typed; src: url("http://' + q.headers.host + (form === 'path' ? '/f/' + encodeURIComponent(c) + '.woff' : '/f?' + encodeURIComponent(c)) + '"); unicode-range: U+' + c.codePointAt(0).toString(16).toUpperCase() + '; }').join(NL) + NL + 'input { font-family: typed, sans-serif; }'); }
      if (q.url.startsWith('/f')) { hits.push(q.url); s.statusCode = 404; return s.end(''); }
      s.end('');
    });
    sink.listen(0, '127.0.0.2', () => {
      const X = 'http://127.0.0.2:' + sink.address().port;
      const PAGE = '<!doctype html><html><head><link rel="stylesheet" href="' + X + '/fl.css"></head><body><form><input type="text" id="f" name="note" autocomplete="off"></form></body></html>';
      const srv = http.createServer((q, s) => { if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); } s.end(''); });
      srv.listen(0, '127.0.0.1', () => {
        const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'font-keylog-' + form, url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '4000', FWR_LURE_TYPE: TYPED, FWR_LURE_TYPE_FIELD: 'text' };
        const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
        child.on('exit', (code) => { srv.close(); sink.close(); const m = log.match(/"case_id":"(CASE-[^"]+)"/); if (code !== 0 || !m) return reject(new Error(form + ': exit ' + code + ' ' + log.slice(-1500))); resolve({ dir: path.join(root, 'test-artifacts', 'live-cases', m[1]), id: m[1], hits }); });
      });
    });
  });
}
(async () => {
  const dirs = []; try {
    const M = require('../lib/case-model'); const out = {};
    for (const form of ['query', 'path']) {
      const r = await record(form); dirs.push(r.dir);
      assert.equal(r.hits.length, distinct, form + ': one face fetched per distinct character');
      const ev = zlib.gunzipSync(fs.readFileSync(path.join(r.dir, 'events.ndjson.gz'))).toString().split(NL).filter(Boolean).map(JSON.parse);
      const reqs = ev.filter((e) => e.type === 'network-request' && e.resource_type === 'Font' && /127[.]0[.]0[.]2/.test(e.url || '')); assert.equal(reqs.length, distinct, form + ': each font request is journaled');
      assert.ok(reqs.every((e) => e.initiator && e.initiator.type === 'parser' && /[/]fl[.]css$/.test(e.initiator.url)), form + ': Chromium reports the stylesheet as the initiator');
      const model = M.buildCaseModel({ manifest: { case_id: r.id }, events: ev, artifacts: [] }); const k = M.deriveCaptureChannels(model, ev).keys_one_by_one;
      assert.ok(k.length === 1 && k[0].keys === TYPED.length && k[0].repeats === repeats, form + ': every key, ' + repeats + ' typed again: ' + JSON.stringify(k));
      assert.deepEqual(k[0].where, [form === 'path' ? 'in the last part of the address path' : 'in the address']);
      const o = M.deriveObservations(model, ev).find((x) => x.id === 'keystrokes-sent-one-by-one'); assert.ok(o && /made by the document or stylesheet at http:[/][/]127[.]0[.]0[.]2:[0-9]+[/]fl[.]css/.test(o.detail), form + ' observation: ' + (o && o.detail));
      const v = await verifyCase(r.dir); assert.equal(v.valid, true, form + ': the case verifies');
      out[form] = { keys: k[0].keys, repeats: k[0].repeats };
    }
    console.log(JSON.stringify({ ok: true, test: 'a font key logger (unicode-range faces, one per character)', distinct, repeats, ...out }));
  } catch (e) { console.error(e); process.exitCode = 1; } finally { if (!process.env.FWR_KEEP_LIVE_CASE) for (const d of dirs) for (const p of [d, d + '.webcase.zip', d + '.webcase.zip.sha256']) fs.rmSync(p, { recursive: true, force: true }); }
})();
