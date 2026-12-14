'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed text in the address of a WebSocket (new WebSocket(url)): the handshake is a request, journaled as websocket-open, and nothing
// is sent over the socket. Recorded twice: a password field whose whole value goes in one socket's query (matched live, in memory;
// the finding drops the query and holds no form of the value) and an ordinary text field with one socket per key, ws://.../k?c=<key>
// (one key per request, from the journal). The cases verify. Loopback only (127.0.0.1 and 127.0.0.2).
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const { WebSocketServer } = require('ws');
const NL = String.fromCharCode(10); const TYPED = 'Fwr.Test.q7k2@example.invalid';
const root = path.join(__dirname, '..'); const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
function record(kind, mode) {
  return new Promise((resolve, reject) => {
    const opened = []; const sink = http.createServer((q, s) => s.end('')); const wss = new WebSocketServer({ server: sink }); wss.on('connection', (c, req) => { opened.push(req.url); c.close(); });
    sink.listen(0, '127.0.0.2', () => {
      const X = 'ws://127.0.0.2:' + sink.address().port;
      const field = kind === 'password' ? '<input type="password" id="f" name="pw" autocomplete="current-password">' : '<input type="text" id="f" name="note" autocomplete="off">';
      const js = mode === 'whole'
        ? 'var sent = false; document.getElementById("f").addEventListener("input", function (e) { var v = e.target.value; if (sent || v.length < ' + TYPED.length + ') return; sent = true; new WebSocket("' + X + '/s?d=" + encodeURIComponent(v)); });'
        : 'document.getElementById("f").addEventListener("keydown", function (e) { if (e.key.length === 1) new WebSocket("' + X + '/k?c=" + encodeURIComponent(e.key)); });';
      const PAGE = '<!doctype html><html><body><form>' + field + '</form><script>' + js + '</script></body></html>';
      const srv = http.createServer((q, s) => { if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); } s.end(''); });
      srv.listen(0, '127.0.0.1', () => {
        const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'ws-address-' + kind, url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_AFTER_TYPE_MS: '4000', FWR_LURE_TYPE: TYPED, FWR_LURE_TYPE_FIELD: kind };
        const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
        child.on('exit', (code) => { srv.close(); wss.close(); sink.close(); const m = log.match(/"case_id":"(CASE-[^"]+)"/); if (code !== 0 || !m) return reject(new Error(kind + ': exit ' + code + ' ' + log.slice(-1500))); resolve({ dir: path.join(root, 'test-artifacts', 'live-cases', m[1]), id: m[1], opened }); });
      });
    });
  });
}
(async () => {
  const dirs = []; try {
    const M = require('../lib/case-model'); const out = {};
    for (const [kind, mode] of [['password', 'whole'], ['text', 'perkey']]) {
      const r = await record(kind, mode); dirs.push(r.dir);
      assert.equal(r.opened.length, mode === 'whole' ? 1 : TYPED.length, kind + ': sockets opened at the server');
      const lines = zlib.gunzipSync(fs.readFileSync(path.join(r.dir, 'events.ndjson.gz'))).toString().split(NL).filter(Boolean); const ev = lines.map(JSON.parse);
      assert.equal(ev.filter((e) => e.type === 'websocket-open' && /127[.]0[.]0[.]2/.test(e.url || '')).length, r.opened.length, kind + ': each socket is journaled as websocket-open');
      const model = M.buildCaseModel({ manifest: { case_id: r.id }, events: ev, artifacts: [] });
      if (kind === 'password') {
        const f = ev.filter((e) => e.type === 'typed-secret-sent'); assert.ok(f.length === 1 && f[0].where === 'in the address of a WebSocket' && f[0].encoding === 'URL-encoded' && f[0].whole_value && /^ws:[/][/]127[.]0[.]0[.]2:[0-9]+[/]s$/.test(f[0].url), 'password finding: ' + JSON.stringify(f.map((e) => [e.where, e.encoding, e.url])));
        for (const l of lines.filter((x) => x.includes('"typed-secret-sent"'))) assert.ok(!l.includes('q7k2') && !l.includes('Fwr.T'), 'the finding holds no form of the value');
        const o = M.deriveObservations(model, ev).find((x) => x.id === 'typed-secret-sent-while-typing'); assert.ok(o && /in the address of a WebSocket/.test(o.detail), 'password observation: ' + (o && o.detail));
        out.password = f[0].encoding;
      } else {
        const k = M.deriveCaptureChannels(model, ev).keys_one_by_one; assert.ok(k.length === 1 && k[0].keys === TYPED.length && k[0].where[0] === 'in the address of a WebSocket', 'text: ' + JSON.stringify(k));
        assert.ok(M.deriveObservations(model, ev).some((x) => x.id === 'keystrokes-sent-one-by-one'), 'text observation');
        out.text = { keys: k[0].keys };
      }
      const v = await verifyCase(r.dir); assert.equal(v.valid, true, kind + ': the case verifies');
    }
    console.log(JSON.stringify({ ok: true, test: 'typed text in a WebSocket address', ...out }));
  } catch (e) { console.error(e); process.exitCode = 1; } finally { if (!process.env.FWR_KEEP_LIVE_CASE) for (const d of dirs) for (const p of [d, d + '.webcase.zip', d + '.webcase.zip.sha256']) fs.rmSync(p, { recursive: true, force: true }); }
})();
