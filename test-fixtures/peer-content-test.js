'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// Page content sent over a WebRTC data channel. Such a channel bypasses the HTTP
// journal, and only samples of its traffic are kept, so a page that sends its own HTML, a picture of itself or session-replay events to
// a peer left no finding saying what was sent. The page here opens a data channel between two peer connections of its own (nothing
// leaves the machine) and sends: a short chat line, its HTML in pieces of 12,000 characters, a PNG made from a canvas (binary), and a
// batch of rrweb-style incremental events.
// Expected: page-content-sent-over-channel events for the HTML (its first piece), the PNG and the replay events, none for the chat
// line; the events hold no content; the case model counts them as page content sent in a WebRTC data-channel message. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const MARK = 'Account 5521-MADEUP balance';
const rows = []; for (let i = 0; i < 60; i++) rows.push(`<li class="row">Line ${i}: <b>${(i * 7.25).toFixed(2)}</b> <span>units</span></li>`);
const PAGE = `<!doctype html><html><head><title>Statement</title></head><body><h1>${MARK}</h1><canvas id="c" width="320" height="200"></canvas><ul>${rows.join('')}</ul>
<script>
(async function () {
  var cv = document.getElementById('c'); var g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 320, 200); g.fillStyle = '#135'; g.font = '18px sans-serif'; g.fillText('made-up statement', 20, 50); for (var i = 0; i < 24; i++) { g.fillStyle = 'hsl(' + (i * 15) + ',60%,50%)'; g.fillRect(10 + i * 12, 90 + (i % 5) * 16, 10, 10); }
  var a = new RTCPeerConnection(); var b = new RTCPeerConnection();
  a.onicecandidate = function (e) { if (e.candidate) b.addIceCandidate(e.candidate); }; b.onicecandidate = function (e) { if (e.candidate) a.addIceCandidate(e.candidate); };
  var got = 0; b.ondatachannel = function (e) { e.channel.onmessage = function () { got += 1; }; };
  var dc = a.createDataChannel('snap'); dc.binaryType = 'arraybuffer';
  dc.onopen = async function () {
    dc.send('hello there, this is only a chat line');
    var html = '<!' + 'doctype html>' + document.documentElement.outerHTML; for (var i = 0; i < html.length; i += 12000) dc.send(html.slice(i, i + 12000));
    var blob = await new Promise(function (res) { cv.toBlob(res, 'image/png'); }); dc.send(await blob.arrayBuffer());
    var evs = []; for (var k = 0; k < 12; k++) evs.push({ type: 3, data: { source: 2, type: 1, id: 40 + k, x: 10 * k, y: 5 * k }, timestamp: 1700000000000 + k * 40 }); dc.send(JSON.stringify(evs));
    setTimeout(function () { fetch('/hit/done?got=' + got); }, 800);
  };
  var offer = await a.createOffer(); await a.setLocalDescription(offer); await b.setRemoteDescription(offer); var ans = await b.createAnswer(); await b.setLocalDescription(ans); await a.setRemoteDescription(ans);
})();
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    const hits = [];
    const srv = http.createServer((q, s) => {
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      if (q.url.startsWith('/hit/')) { hits.push(q.url); return s.end('ok'); }
      s.end('');
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'peer-content', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '7000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, hits }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, hits } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  const done = hits.find((h) => /\/hit\/done/.test(h)); assert.ok(done, 'the channel opened and the page sent its messages: ' + log.slice(-600)); assert.ok(Number(done.split('got=')[1]) >= 4, 'the peer got them: ' + done);
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  const pc = ev.filter((e) => e.type === 'page-content-sent-over-channel'); const kinds = pc.map((e) => e.content_kind + (e.format ? ':' + e.format : ''));
  assert.ok(kinds.includes('html') && kinds.includes('image:PNG') && kinds.includes('replay-events'), 'the HTML, the picture and the replay events are recognised: ' + JSON.stringify(kinds));
  assert.ok(pc.every((e) => e.channel === 'webrtc-datachannel' && e.channel_label === 'snap' && e.peer === true && e.message_kept === false && e.message_bytes > 0), 'each names the channel and says the message is not kept');
  assert.ok(pc.length <= 6, 'the chat line and the later pieces without a document start are not counted: ' + JSON.stringify(kinds));
  assert.ok(!pc.some((e) => JSON.stringify(e).includes(MARK) || JSON.stringify(e).includes('chat line')), 'the events hold nothing of what was sent');
  const M = require('../lib/case-model'); ev.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mod = M.buildCaseModel({ manifest: { case_id: m[1] }, events: ev, artifacts: [] });
  const sent = M.deriveCaptureChannels(mod, mod.events || ev).page_content_sent.filter((p) => p.where === 'WebRTC data-channel message'); assert.ok(sent.some((p) => p.kind === 'html') && sent.some((p) => p.kind === 'image' && p.format === 'PNG') && sent.some((p) => p.kind === 'replay-events'), JSON.stringify(sent.map((p) => [p.kind, p.format, p.bytes])));
  const obs = M.deriveObservations(mod, mod.events || ev, M.extractIndicators(mod, mod.events || ev)).filter((o) => o.id === 'page-content-sent'); assert.ok(obs.some((o) => /^Page HTML sent to the peer of a WebRTC data channel in a WebRTC data-channel message/.test(o.title) && /the message is not in the case/.test(o.detail)), JSON.stringify(obs.map((o) => o.title)));
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
  console.log(JSON.stringify({ ok: true, test: 'page content sent over a WebRTC data channel', recognised: kinds }));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
