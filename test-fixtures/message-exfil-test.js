'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Typed text handed to another origin's frame with postMessage. A page embeds a frame from another origin and, on every
// input event of its password field, posts the field's value to that frame, and each key on its own. The frame sends nothing over the
// network here; a real one would encrypt before sending, so the message is the one place the typed text crosses in the clear. Typed
// text was compared only with what went out over the network, WebRTC and WebTransport, so this was not found.
// Expected: typed-secret-sent whose place says a message was posted to the other origin's frame, naming that origin, holding no value;
// the frame's own records keep only the hook's samples. A second after loading, the page also posts its own HTML to that frame
// (a snapshot handed over before an encrypted upload): expected page-content-sent-over-channel for the posted message and the observation
// "Page HTML sent to a frame of <origin> in a posted message". A second frame of that origin is handed a MessageChannel port
// when the page loads (a frame of another host, localhost: the matcher tells a value once per destination host), and the page sends the field's value through the port as well; messages through a port never reach the window
// listener, so previously they were not read. Expected: typed-secret-sent whose place names a MessageChannel port. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const SECRET = 'Fwr.Msg5-Test@Key'; // made up

const page = (framePort, portFramePort) => `<!doctype html><html><body style="font:16px sans-serif">
<input id="p" type="password" name="password" aria-label="Password" style="width:300px">
<iframe id="f" src="http://127.0.0.1:${framePort}/frame" style="width:300px;height:60px;border:1px solid #888"></iframe>
<iframe id="g" src="http://localhost:${portFramePort}/frame2" style="width:300px;height:60px;border:1px solid #888"></iframe>
<script>var p = document.getElementById('p'); var f = document.getElementById('f'); var last = ''; var ch = new MessageChannel(); var g = document.getElementById('g'); g.addEventListener('load', function () { g.contentWindow.postMessage({ t: 'hello' }, '*', [ch.port2]); });
setTimeout(function () { var w = f.contentWindow; if (w) w.postMessage({ t: 'snap', html: document.documentElement.outerHTML }, '*'); }, 1000);
p.addEventListener('input', function () { var v = p.value; var w = f.contentWindow; if (!w) return; w.postMessage({ t: 'k', k: v.slice(last.length) }, '*'); w.postMessage({ t: 'v', v: v, at: Date.now() }, '*'); ch.port1.postMessage({ field: v }); last = v; });</script>
</body></html>`;
const FRAME2 = '<!doctype html><html><body style="font:12px sans-serif">port<script>var got = 0; window.addEventListener("message", function (e) { var pt = e.ports && e.ports[0]; if (!pt) return; pt.onmessage = function () { got++; document.body.textContent = "port " + got; }; });</script></body></html>';
const FRAME = `<!doctype html><html><body style="font:12px sans-serif">widget<script>var n = 0; window.addEventListener('message', function () { n++; document.body.textContent = 'widget ' + n; });</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const frameSrv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(q.url === '/frame' ? FRAME : q.url === '/frame2' ? FRAME2 : ''); });
    const portSrv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(q.url === '/frame2' ? FRAME2 : ''); });
    frameSrv.listen(0, '127.0.0.1', () => { portSrv.listen(0, '127.0.0.1', () => {
      const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(q.url === '/' ? page(frameSrv.address().port, portSrv.address().port) : ''); });
      srv.listen(0, '127.0.0.1', () => {
        const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'message-exfil', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_AFTER_TYPE_MS: '2500', FWR_LURE_TYPE: SECRET, FWR_LURE_TYPE_FIELD: 'password', FWR_LURE_NO_CLICK: '1' };
        const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
        child.on('exit', (code) => { srv.close(); frameSrv.close(); portSrv.close(); resolve({ code, log, framePort: frameSrv.address() ? frameSrv.address().port : null }); });
        child.on('error', reject);
      });
    }); });
  });
}

(async () => {
  const { code, log } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.ok(/typing a \d+-character test value into password field/.test(log), 'the driver typed into the password field: ' + log.slice(-1500));
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse); const byId = new Map(ev.map((e) => [e.event_id, e]));
  const msgs = ev.filter((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'cross-context-message' && e.hook_data && e.hook_data.cross_origin);
  assert.ok(msgs.length >= 1, 'the frame’s messages are journaled: ' + ev.filter((e) => e.hook_event_name === 'cross-context-message').length);
  const typedTab = (ev.find((e) => e.type === 'input' && e.field && e.field.type === 'password') || {}).tab_id; assert.ok(typedTab, 'the typing is journaled');
  const sent = ev.filter((e) => e.type === 'typed-secret-sent');
  assert.ok(sent.some((e) => e.whole_value === true && e.tab_id === typedTab && /message posted/.test(e.where || '') && /127\.0\.0\.1:\d+/.test(e.where || '') && e.message_kept === false), 'typed-secret-sent names the message to the other origin: ' + JSON.stringify(sent).slice(0, 1500));
  assert.ok(sent.some((e) => e.whole_value === true && /through a MessageChannel port/.test(e.where || '') && e.message_kept === false), 'typed-secret-sent names the port: ' + JSON.stringify(sent.map((e) => [e.whole_value, e.where])).slice(0, 1500));
  const cited = sent.map((e) => byId.get(e.ref_event_id)).filter(Boolean); assert.ok(cited.some((e) => e.hook_event_name === 'cross-context-message'), 'it cites the frame’s message event: ' + JSON.stringify(cited.map((e) => e.type + ':' + (e.hook_event_name || ''))));
  const findings = ev.filter((e) => /^typed-(secret-sent|value-hash-sent|text-encrypted|text-stored)$/.test(e.type)); assert.ok(findings.every((e) => !JSON.stringify(e).includes(SECRET.slice(0, 9))), 'no finding holds the value');
  const pc = ev.filter((e) => e.type === 'page-content-sent-over-channel' && e.channel === 'post-message'); assert.ok(pc.some((e) => e.content_kind === 'html' && /^http:\/\/127\.0\.0\.1:\d+$/.test(e.posted_to || '') && e.message_kept === false), 'the page HTML posted to the frame is recorded: ' + JSON.stringify(pc).slice(0, 800));
  const model = require('../lib/case-model'); const mm = model.buildCaseModel({ manifest: { case_id: m[1] }, events: ev.map((e) => Object.assign(e, { _ms: Date.parse(e.timestamp_utc) })), artifacts: [] }); const es = mm.events || ev; const obs = model.deriveObservations(mm, es, model.extractIndicators(mm, es));
  assert.ok(obs.some((o) => o.id === 'page-content-sent' && o.weight === 'notable' && /^Page HTML sent to a frame of http:\/\/127\.0\.0\.1:\d+ in a posted message$/.test(o.title)), 'the case tells it: ' + JSON.stringify(obs.filter((o) => /page-content/.test(o.id)).map((o) => [o.weight, o.title])));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'typed text posted to another origin\u2019s frame', sent: sent.length, where: (sent[0] || {}).where }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
