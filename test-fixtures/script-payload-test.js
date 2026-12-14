'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// A response that is a PowerShell script is told as that. A bare IP address from a ClickFix chain served 559 KB of obfuscated
// PowerShell as the page (the stage a pasted command fetches), and the case said only that the host was an IP address.
// Page (loopback): a made-up, harmless text in that style (type accelerators, the format operator, backtick-broken names), sent as
// text/plain. Nothing in it does anything, and nothing is run.
// Expected: a script-payload-served event (PowerShell, obfuscated, is_page, the body's artifact); the finding "127.0.0.1 served an
// obfuscated PowerShell script as the page" (high); the case verifies. Loopback only; made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const BODY = '${T`e1}= [TyPE]("{0}{2}{1}"-F\'Sys\',\'m.Text\',\'te\') ; ${T`e2} = [tYpE]("{0}{1}" -F \'St\',\'ring\'); # a made-up text for a test: it names nothing that exists and does nothing\n' + '# filler line of the test body\n'.repeat(40);
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/plain; charset=utf-8'); s.end(BODY); });
srv.listen(0, () => {
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'script-payload', url: 'http://127.0.0.1:' + srv.address().port + '/Wmdrb' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_DOWNLOADS: 'block', FWR_LURE_LOAD_MS: '4000' }; delete env.FWR_LURE_STEPS; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
      const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      const sp = ev.filter((e) => e.type === 'script-payload-served'); assert.equal(sp.length, 1, JSON.stringify(sp.map((e) => [e.url, e.language])));
      assert.ok(sp[0].language === 'PowerShell' && sp[0].obfuscated === true && sp[0].is_page === true && sp[0].byte_length === Buffer.byteLength(BODY) && sp[0].artifact_id && (sp[0].signals || []).length >= 2, JSON.stringify(sp[0]));
      const art = fs.readdirSync(path.join(dir, 'artifacts')).find((f) => f.startsWith(sp[0].sha256)); assert.ok(art && fs.readFileSync(path.join(dir, 'artifacts', art), 'utf8') === BODY, 'the body is kept as it was sent');
      const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] }); const es = mod.events || ev; const obs = M.deriveObservations(mod, es, M.extractIndicators(mod, es));
      const f = obs.find((o) => o.id === 'script-payload-served'); assert.ok(f && f.weight === 'high' && /^127\.0\.0\.1 served an obfuscated PowerShell script as the page/.test(f.title), JSON.stringify(obs.map((o) => [o.id, o.title])));
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'a response that is a PowerShell script, told as that' }));
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
