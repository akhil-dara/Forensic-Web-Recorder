'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A file a page links to download, and the password it shows for it, reported without a click. A judicial-notice lure was
// recorded with no click and reported as clear: a full-screen picture of a prosecutor's site, a card with "Contrasena del documento
// PDF: 774552" and a link with the download attribute to a .zip on another site. A download is reported only once it starts.
// Page (loopback): the same shape, the file on another host (localhost, while the page is 127.0.0.1). Nothing is clicked.
// Expected: a download-link-in-markup event with the file's name, host, the download attribute and the password wording; the finding
// "The page links a file to download from localhost (...) and shows a password with it" (high); no request for the file; the case
// verifies. Loopback only; made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const asked = [];
const srv = http.createServer((q, s) => { asked.push(q.url); if (q.url.startsWith('/files/')) { s.statusCode = 404; return s.end('not served in this test'); } s.setHeader('content-type', 'text/html; charset=utf-8');
  s.end('<!doctype html><html><head><meta charset="utf-8"><title>Acceso a Documentaci\u00f3n Oficial</title></head><body><div class="card"><div>Acceso a Documentaci\u00f3n</div><div>Contrase\u00f1a del documento PDF:<br> <span>774552</span></div><a href="http://localhost:' + srv.address().port + '/files/COMUNICACION%20EXP%20790.zip" download="COMUNICACION EXP 790.zip">Descargar Archivo</a></div></body></html>'); });
srv.listen(0, () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'download-link', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_DOWNLOADS: 'block', FWR_LURE_LOAD_MS: '4000' }; delete env.FWR_LURE_STEPS; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      const links = ev.filter((e) => e.type === 'download-link-in-markup'); assert.equal(links.length, 1, 'one event for the link, however many snapshots held it: ' + JSON.stringify(links.map((e) => [e.href, e.snapshot_reason])));
      const l = links[0]; assert.ok(l.host === 'localhost' && l.file_name === 'COMUNICACION EXP 790.zip' && l.extension === 'zip' && l.other_host === true && l.download_attribute === true && l.link_text === 'Descargar Archivo' && /774552/.test(l.password_text || '') && l.snapshot_artifact_id, JSON.stringify(l));
      assert.ok(!asked.some((u) => u.startsWith('/files/')), 'the file was not asked for: ' + JSON.stringify(asked)); assert.ok(!ev.some((e) => /^download-(started|complete|blocked)/.test(e.type)), 'and no download is in the journal');
      const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev; const obs = M.deriveObservations(mod, es, M.extractIndicators(mod, es));
      const f = obs.find((o) => o.id === 'download-link-with-password'); assert.ok(f && f.weight === 'high' && /from localhost \(COMUNICACION EXP 790\.zip\) and shows a password with it/.test(f.title), JSON.stringify(obs.map((o) => [o.id, o.title])));
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'a file a page links to download and the password it shows, reported without a click' }));
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
